import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ErrorEnvelope, SuccessEnvelope } from "@sms/contracts";
import type {
  AdmissionApplication,
  AdmissionList,
  Student,
  StudentList,
} from "@sms/contracts";
import { P5Fixture } from "../../test-support/fixture.js";

// P8-06 integration: admission applications through the full AppModule
// pipeline — generated application numbers, the status machine (illegal
// transitions → 409), rejection note requirement, the approve-to-student
// transaction (student + guardian + first enrollment atomically) and the
// rollback when any step of the approval fails.

const fx = new P5Fixture();

function server(): Parameters<typeof request>[0] {
  return fx.app.getHttpServer();
}

beforeAll(async () => {
  await fx.start();
});

afterAll(async () => {
  await fx.stop();
});

interface Structure {
  yearId: string;
  classId: string;
  sectionId: string;
  otherSectionId: string;
}

async function createStructure(sid: string, label: string): Promise<Structure> {
  const year = await fx.postWithCsrf(sid, "/api/v1/academic-years", {
    name: `Year ${label}`,
    startsOn: "2026-01-01",
    endsOn: "2026-12-31",
  });
  const klass = await fx.postWithCsrf(sid, "/api/v1/classes", {
    name: `Class 6 ${label}`,
    code: `C6${label}`,
  });
  const classId = (klass.body as SuccessEnvelope<{ id: string }>).data.id;
  const section = await fx.postWithCsrf(sid, "/api/v1/sections", {
    classId,
    name: "A",
    capacity: 40,
  });
  const otherSection = await fx.postWithCsrf(sid, "/api/v1/sections", {
    classId,
    name: "B",
    capacity: 40,
  });
  return {
    yearId: (year.body as SuccessEnvelope<{ id: string }>).data.id,
    classId,
    sectionId: (section.body as SuccessEnvelope<{ id: string }>).data.id,
    otherSectionId: (otherSection.body as SuccessEnvelope<{ id: string }>).data
      .id,
  };
}

describe("P8-06: admissions API", () => {
  it("runs the status machine and approves into a student atomically", async () => {
    const admin = await fx.registerAdmin("admissions-a");
    const structure = await createStructure(admin.sid, `A${fx.runId}`);

    const created = await fx.postWithCsrf(admin.sid, "/api/v1/admissions", {
      applicantName: "New Applicant",
      dateOfBirth: "2014-06-15",
      gender: "female",
      guardianName: "Applicant Guardian",
      guardianPhone: "01700000009",
      guardianEmail: `guardian-${fx.runId}@example.test`,
      previousSchool: "Old School",
      targetAcademicYearId: structure.yearId,
      targetClassId: structure.classId,
      targetSectionId: structure.sectionId,
    });
    expect(created.status).toBe(201);
    const application = (created.body as SuccessEnvelope<AdmissionApplication>)
      .data;
    expect(application.applicationNo).toMatch(/^\d{4}-\d{4}$/);
    expect(application).toMatchObject({
      status: "draft",
      applicantName: "New Applicant",
      targetClassName: `Class 6 A${fx.runId}`,
      studentId: null,
    });

    // Illegal transition: draft → approved answers 409.
    const illegal = await fx.postWithCsrf(
      admin.sid,
      `/api/v1/admissions/${application.id}/transition`,
      { to: "approved" },
    );
    expect(illegal.status).toBe(409);

    // draft → submitted → under_review.
    const submitted = await fx.postWithCsrf(
      admin.sid,
      `/api/v1/admissions/${application.id}/transition`,
      { to: "submitted" },
    );
    expect(submitted.status).toBe(200);
    expect(
      (submitted.body as SuccessEnvelope<AdmissionApplication>).data.status,
    ).toBe("submitted");

    // Editing after submission is refused.
    const editAfterSubmit = await fx.sendWithCsrf(
      "patch",
      admin.sid,
      `/api/v1/admissions/${application.id}`,
      { version: 1, applicantName: "Changed" },
    );
    expect(editAfterSubmit.status).toBe(409);

    const review = await fx.postWithCsrf(
      admin.sid,
      `/api/v1/admissions/${application.id}/transition`,
      { to: "under_review" },
    );
    expect(review.status).toBe(200);

    // Approve with placement → student + guardian + first enrollment.
    const approved = await fx.postWithCsrf(
      admin.sid,
      `/api/v1/admissions/${application.id}/transition`,
      {
        to: "approved",
        decisionNote: "Welcome",
        placement: { rollNo: 5 },
      },
    );
    expect(approved.status).toBe(200);
    const approvedData = (
      approved.body as SuccessEnvelope<AdmissionApplication>
    ).data;
    expect(approvedData.status).toBe("approved");
    expect(approvedData.studentId).toBeTruthy();

    const student = await fx.authed(
      request(server()).get(`/api/v1/students/${approvedData.studentId ?? ""}`),
      admin.sid,
    );
    expect(student.status).toBe(200);
    const studentData = (student.body as SuccessEnvelope<Student>).data;
    expect(studentData).toMatchObject({
      fullName: "New Applicant",
      gender: "female",
      dateOfBirth: "2014-06-15",
      status: "active",
    });
    expect(studentData.guardians).toHaveLength(1);
    expect(studentData.guardians[0]).toMatchObject({
      fullName: "Applicant Guardian",
      phone: "01700000009",
      isPrimary: true,
    });
    expect(studentData.currentEnrollment).toMatchObject({
      academicYearId: structure.yearId,
      classId: structure.classId,
      sectionId: structure.sectionId,
      rollNo: 5,
      status: "active",
    });

    // approved is terminal: further transitions answer 409.
    const afterApproval = await fx.postWithCsrf(
      admin.sid,
      `/api/v1/admissions/${application.id}/transition`,
      { to: "rejected", decisionNote: "Too late" },
    );
    expect(afterApproval.status).toBe(409);
  });

  it("requires a note to reject and rolls the whole approval back on failure", async () => {
    const admin = await fx.registerAdmin("admissions-b");
    const structure = await createStructure(admin.sid, `B${fx.runId}`);

    const create = async (name: string): Promise<AdmissionApplication> => {
      const res = await fx.postWithCsrf(admin.sid, "/api/v1/admissions", {
        applicantName: name,
        guardianName: "Guardian",
        guardianPhone: "01722222222",
        targetAcademicYearId: structure.yearId,
        targetClassId: structure.classId,
        targetSectionId: structure.sectionId,
      });
      return (res.body as SuccessEnvelope<AdmissionApplication>).data;
    };
    const toUnderReview = async (id: string): Promise<void> => {
      await fx.postWithCsrf(admin.sid, `/api/v1/admissions/${id}/transition`, {
        to: "submitted",
      });
      await fx.postWithCsrf(admin.sid, `/api/v1/admissions/${id}/transition`, {
        to: "under_review",
      });
    };

    const rejectedCandidate = await create("Rejected Applicant");
    await toUnderReview(rejectedCandidate.id);
    const noNote = await fx.postWithCsrf(
      admin.sid,
      `/api/v1/admissions/${rejectedCandidate.id}/transition`,
      { to: "rejected" },
    );
    expect(noNote.status).toBe(422);
    expect(
      (noNote.body as ErrorEnvelope).error.fieldErrors?.decisionNote,
    ).toBeTruthy();

    const rejected = await fx.postWithCsrf(
      admin.sid,
      `/api/v1/admissions/${rejectedCandidate.id}/transition`,
      { to: "rejected", decisionNote: "Documents incomplete" },
    );
    expect(rejected.status).toBe(200);
    expect(
      (rejected.body as SuccessEnvelope<AdmissionApplication>).data,
    ).toMatchObject({
      status: "rejected",
      decisionNote: "Documents incomplete",
      studentId: null,
    });

    // Atomic approval: a student already holds roll 1 in the section; the
    // approval of a second application with the same roll must fail and leave
    // no student, guardian or enrollment behind.
    const existingStudent = await fx.postWithCsrf(
      admin.sid,
      "/api/v1/students",
      {
        fullName: "Existing Roll Holder",
        enrollment: {
          academicYearId: structure.yearId,
          classId: structure.classId,
          sectionId: structure.sectionId,
          rollNo: 1,
        },
      },
    );
    expect(existingStudent.status).toBe(201);

    const doomed = await create("Doomed Applicant");
    await toUnderReview(doomed.id);
    const conflict = await fx.postWithCsrf(
      admin.sid,
      `/api/v1/admissions/${doomed.id}/transition`,
      { to: "approved", placement: { rollNo: 1 } },
    );
    expect(conflict.status).toBe(422);
    expect(
      (conflict.body as ErrorEnvelope).error.fieldErrors?.rollNo,
    ).toBeTruthy();

    const afterFailure = await fx.authed(
      request(server()).get(`/api/v1/admissions/${doomed.id}`),
      admin.sid,
    );
    expect(
      (afterFailure.body as SuccessEnvelope<AdmissionApplication>).data.status,
    ).toBe("under_review");

    const students = await fx.authed(
      request(server()).get("/api/v1/students?search=Doomed&pageSize=10"),
      admin.sid,
    );
    expect(
      (students.body as SuccessEnvelope<StudentList>).data.totalItems,
    ).toBe(0);

    const list = await fx.authed(
      request(server()).get("/api/v1/admissions?status=rejected"),
      admin.sid,
    );
    expect(list.status).toBe(200);
    expect((list.body as SuccessEnvelope<AdmissionList>).data.totalItems).toBe(
      1,
    );
  });

  it("restricts admissions to admins and isolates tenants", async () => {
    const adminA = await fx.registerAdmin("admissions-c");
    const adminB = await fx.registerAdmin("admissions-d");
    const structure = await createStructure(adminA.sid, `C${fx.runId}`);

    const created = await fx.postWithCsrf(adminA.sid, "/api/v1/admissions", {
      applicantName: "Tenant A Applicant",
      guardianName: "Guardian",
      guardianPhone: "01733333333",
      targetAcademicYearId: structure.yearId,
      targetClassId: structure.classId,
    });
    const application = (created.body as SuccessEnvelope<AdmissionApplication>)
      .data;

    const foreign = await fx.authed(
      request(server()).get(`/api/v1/admissions/${application.id}`),
      adminB.sid,
    );
    expect(foreign.status).toBe(404);

    // A teacher lacks admissions.review.
    const teacher = await fx.registerPlainUser("admissions-teacher");
    await fx.ownerRun(
      { schoolId: adminA.schoolId, userId: teacher.userId },
      `INSERT INTO school_memberships (school_id, user_id, role)
       VALUES ($1, $2, 'teacher')`,
      [adminA.schoolId, teacher.userId],
    );
    const teacherSid = await fx.loginAs(teacher.email, teacher.password);
    await fx.postWithCsrf(teacherSid, "/api/v1/auth/active-school", {
      schoolId: adminA.schoolId,
    });
    const denied = await fx.authed(
      request(server()).get("/api/v1/admissions"),
      teacherSid,
    );
    expect(denied.status).toBe(403);
  });
});
