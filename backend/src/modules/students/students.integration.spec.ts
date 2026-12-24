import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ErrorEnvelope, SuccessEnvelope } from "@sms/contracts";
import type {
  EnrollmentList,
  Student,
  StudentList,
  DuplicateSuspectList,
} from "@sms/contracts";
import { P5Fixture } from "../../test-support/fixture.js";

// P8-03/P8-04 integration: the students API through the full AppModule
// pipeline (RLS as sms_app): generated student codes (P8-02 concurrency),
// duplicate-suspect detection, search+filter+sort+page, optimistic updates,
// deactivate-not-delete, teacher scope limited to assignments, tenant
// isolation and the photo link (cross-tenant file rejected).

const fx = new P5Fixture();

beforeAll(async () => {
  await fx.start();
});

afterAll(async () => {
  await fx.stop();
});

function server(): Parameters<typeof request>[0] {
  return fx.app.getHttpServer();
}

interface Structure {
  yearId: string;
  classAId: string;
  classBId: string;
  sectionAId: string;
  sectionBId: string;
}

async function createStructure(sid: string, label: string): Promise<Structure> {
  const year = await fx.postWithCsrf(sid, "/api/v1/academic-years", {
    name: `Year ${label}`,
    startsOn: "2026-01-01",
    endsOn: "2026-12-31",
  });
  expect(year.status).toBe(201);
  const yearId = (year.body as SuccessEnvelope<{ id: string }>).data.id;

  const classA = await fx.postWithCsrf(sid, "/api/v1/classes", {
    name: `Class 6 ${label}`,
    code: `C6${label}`,
  });
  expect(classA.status).toBe(201);
  const classAId = (classA.body as SuccessEnvelope<{ id: string }>).data.id;

  const classB = await fx.postWithCsrf(sid, "/api/v1/classes", {
    name: `Class 7 ${label}`,
    code: `C7${label}`,
  });
  expect(classB.status).toBe(201);
  const classBId = (classB.body as SuccessEnvelope<{ id: string }>).data.id;

  const sectionA = await fx.postWithCsrf(sid, "/api/v1/sections", {
    classId: classAId,
    name: "A",
    capacity: 40,
  });
  expect(sectionA.status).toBe(201);
  const sectionAId = (sectionA.body as SuccessEnvelope<{ id: string }>).data.id;

  const sectionB = await fx.postWithCsrf(sid, "/api/v1/sections", {
    classId: classBId,
    name: "B",
    capacity: 40,
  });
  expect(sectionB.status).toBe(201);
  const sectionBId = (sectionB.body as SuccessEnvelope<{ id: string }>).data.id;

  return { yearId, classAId, classBId, sectionAId, sectionBId };
}

describe("P8-03: students API", () => {
  it("creates students with generated codes, guardians and an enrollment", async () => {
    const admin = await fx.registerAdmin("students-a");
    const structure = await createStructure(admin.sid, `A${fx.runId}`);

    const first = await fx.postWithCsrf(admin.sid, "/api/v1/students", {
      fullName: "Rahim Uddin",
      dateOfBirth: "2014-03-12",
      gender: "male",
      admittedOn: "2026-01-05",
      guardians: [
        {
          fullName: "Karim Uddin",
          phone: "01700000001",
          relation: "father",
          isPrimary: true,
        },
        { fullName: "Salma Begum", phone: "01700000002", relation: "mother" },
      ],
      enrollment: {
        academicYearId: structure.yearId,
        classId: structure.classAId,
        sectionId: structure.sectionAId,
        rollNo: 1,
      },
    });
    expect(first.status).toBe(201);
    const created = (first.body as SuccessEnvelope<Student>).data;
    expect(created.studentCode).toMatch(/^\d{4}-\d{4}$/);
    expect(created).toMatchObject({
      fullName: "Rahim Uddin",
      dateOfBirth: "2014-03-12",
      gender: "male",
      status: "active",
      version: 1,
    });
    expect(created.guardians).toHaveLength(2);
    expect(created.guardians.filter((g) => g.isPrimary)).toHaveLength(1);
    expect(created.currentEnrollment).toMatchObject({
      academicYearId: structure.yearId,
      classId: structure.classAId,
      sectionId: structure.sectionAId,
      rollNo: 1,
      status: "active",
    });

    // Second student gets the next sequence number; manual code override works.
    const second = await fx.postWithCsrf(admin.sid, "/api/v1/students", {
      fullName: "Ayesha Siddika",
      dateOfBirth: "2015-07-20",
      gender: "female",
      enrollment: {
        academicYearId: structure.yearId,
        classId: structure.classAId,
        sectionId: structure.sectionAId,
        rollNo: 2,
      },
    });
    expect(second.status).toBe(201);
    const secondData = (second.body as SuccessEnvelope<Student>).data;
    expect(secondData.studentCode).not.toBe(created.studentCode);

    const manual = await fx.postWithCsrf(admin.sid, "/api/v1/students", {
      fullName: "Manual Code Student",
      studentCode: "MANUAL-001",
    });
    expect(manual.status).toBe(201);
    expect((manual.body as SuccessEnvelope<Student>).data.studentCode).toBe(
      "MANUAL-001",
    );
    const duplicateCode = await fx.postWithCsrf(admin.sid, "/api/v1/students", {
      fullName: "Another Manual Student",
      studentCode: "MANUAL-001",
    });
    expect(duplicateCode.status).toBe(422);
    expect(
      (duplicateCode.body as ErrorEnvelope).error.fieldErrors?.studentCode,
    ).toBeTruthy();

    // Same roll number in the same section → 422 fieldErrors.rollNo.
    const duplicateRoll = await fx.postWithCsrf(admin.sid, "/api/v1/students", {
      fullName: "Clashing Roll",
      enrollment: {
        academicYearId: structure.yearId,
        classId: structure.classAId,
        sectionId: structure.sectionAId,
        rollNo: 1,
      },
    });
    expect(duplicateRoll.status).toBe(422);
    expect(
      (duplicateRoll.body as ErrorEnvelope).error.fieldErrors?.rollNo,
    ).toBeTruthy();

    // A section of another class → 422 fieldErrors.sectionId.
    const badSection = await fx.postWithCsrf(admin.sid, "/api/v1/students", {
      fullName: "Wrong Section",
      enrollment: {
        academicYearId: structure.yearId,
        classId: structure.classAId,
        sectionId: structure.sectionBId,
      },
    });
    expect(badSection.status).toBe(422);
    expect(
      (badSection.body as ErrorEnvelope).error.fieldErrors?.sectionId,
    ).toBeTruthy();

    // A future date of birth → 422 fieldErrors.dateOfBirth.
    const futureDob = await fx.postWithCsrf(admin.sid, "/api/v1/students", {
      fullName: "Time Traveller",
      dateOfBirth: "2999-01-01",
    });
    expect(futureDob.status).toBe(422);
    expect(
      (futureDob.body as ErrorEnvelope).error.fieldErrors?.dateOfBirth,
    ).toBeTruthy();
  });

  it("produces unique codes under concurrent creates (P8-02)", async () => {
    const admin = await fx.registerAdmin("students-race");

    const responses = await Promise.all(
      Array.from({ length: 8 }, (_, index) =>
        fx.postWithCsrf(admin.sid, "/api/v1/students", {
          fullName: `Race Student ${index}`,
        }),
      ),
    );
    const codes = responses.map(
      (res) => (res.body as SuccessEnvelope<Student>).data.studentCode,
    );
    for (const res of responses) expect(res.status).toBe(201);
    expect(new Set(codes).size).toBe(8);
  });

  it("warns about duplicate suspects and requires explicit confirmation", async () => {
    const admin = await fx.registerAdmin("students-dup");
    const base = {
      fullName: "Duplicate Boy",
      dateOfBirth: "2014-02-02",
      guardians: [
        {
          fullName: "Duplicate Guardian",
          phone: "01711111111",
          relation: "father",
          isPrimary: true,
        },
      ],
    };
    const created = await fx.postWithCsrf(admin.sid, "/api/v1/students", base);
    expect(created.status).toBe(201);

    const suspects = await fx.authed(
      request(server()).get(
        "/api/v1/students/duplicate-suspects?fullName=Duplicate%20Boy&dateOfBirth=2014-02-02",
      ),
      admin.sid,
    );
    expect(suspects.status).toBe(200);
    const suspectsData = (
      suspects.body as SuccessEnvelope<DuplicateSuspectList>
    ).data;
    expect(suspectsData.items).toHaveLength(1);

    const blocked = await fx.postWithCsrf(admin.sid, "/api/v1/students", base);
    expect(blocked.status).toBe(409);
    expect((blocked.body as ErrorEnvelope).error.code).toBe("CONFLICT");

    const confirmed = await fx.postWithCsrf(admin.sid, "/api/v1/students", {
      ...base,
      confirmDuplicate: true,
    });
    expect(confirmed.status).toBe(201);
  });

  it("combines search, filter, sort and pagination", async () => {
    const admin = await fx.registerAdmin("students-list");
    const structure = await createStructure(admin.sid, `L${fx.runId}`);

    const names = Array.from(
      { length: 12 },
      (_, index) => `Student ${String(index + 1).padStart(2, "0")}`,
    );
    for (const [index, fullName] of names.entries()) {
      const res = await fx.postWithCsrf(admin.sid, "/api/v1/students", {
        fullName,
        dateOfBirth: `2014-0${(index % 9) + 1}-15`,
        guardians: [
          {
            fullName: `Guardian ${index}`,
            phone: `0180000${String(index).padStart(4, "0")}`,
            relation: "father",
            isPrimary: true,
          },
        ],
        enrollment: {
          academicYearId: structure.yearId,
          classId: structure.classAId,
          sectionId: structure.sectionAId,
          rollNo: index + 1,
        },
      });
      expect(res.status).toBe(201);
    }

    const page = await fx.authed(
      request(server()).get(
        `/api/v1/students?page=1&pageSize=10&search=student&sortBy=fullName&sortOrder=desc&classId=${structure.classAId}&status=active`,
      ),
      admin.sid,
    );
    expect(page.status).toBe(200);
    const data = (page.body as SuccessEnvelope<StudentList>).data;
    expect(data.page).toBe(1);
    expect(data.pageSize).toBe(10);
    expect(data.totalItems).toBe(12);
    expect(data.totalPages).toBe(2);
    expect(data.items).toHaveLength(10);
    expect(data.items[0]?.fullName).toBe("Student 12");
    expect(data.items[0]?.className).toBe(`Class 6 L${fx.runId}`);
    expect(data.items[0]?.guardianPhone).toBe("01800000011");

    const secondPage = await fx.authed(
      request(server()).get(
        `/api/v1/students?page=2&pageSize=10&search=student&sortBy=fullName&sortOrder=desc&classId=${structure.classAId}`,
      ),
      admin.sid,
    );
    expect(
      (secondPage.body as SuccessEnvelope<StudentList>).data.items,
    ).toHaveLength(2);

    // Search by guardian phone finds the student (Business Spec §7.2).
    const byPhone = await fx.authed(
      request(server()).get("/api/v1/students?search=01800000011"),
      admin.sid,
    );
    expect((byPhone.body as SuccessEnvelope<StudentList>).data.totalItems).toBe(
      1,
    );

    // Filter by status=active AND section excludes nobody here; an unknown
    // filter value is rejected by the strict query schema (422).
    const invalid = await fx.authed(
      request(server()).get("/api/v1/students?status=unknown"),
      admin.sid,
    );
    expect(invalid.status).toBe(422);
  });

  it("updates with optimistic version, deactivates and keeps history", async () => {
    const admin = await fx.registerAdmin("students-update");
    const structure = await createStructure(admin.sid, `U${fx.runId}`);
    const created = await fx.postWithCsrf(admin.sid, "/api/v1/students", {
      fullName: "Update Me",
      enrollment: {
        academicYearId: structure.yearId,
        classId: structure.classAId,
        sectionId: structure.sectionAId,
        rollNo: 1,
      },
    });
    const student = (created.body as SuccessEnvelope<Student>).data;

    const updated = await fx.sendWithCsrf(
      "patch",
      admin.sid,
      `/api/v1/students/${student.id}`,
      {
        version: 1,
        fullName: "Updated Name",
        phone: "01900000000",
        guardians: [
          {
            fullName: "New Guardian",
            phone: "01900000001",
            relation: "mother",
            isPrimary: true,
          },
        ],
      },
    );
    expect(updated.status).toBe(200);
    const afterUpdate = (updated.body as SuccessEnvelope<Student>).data;
    expect(afterUpdate).toMatchObject({
      fullName: "Updated Name",
      phone: "01900000000",
      version: 2,
    });
    expect(afterUpdate.guardians).toHaveLength(1);
    expect(afterUpdate.guardians[0]?.relation).toBe("mother");

    const stale = await fx.sendWithCsrf(
      "patch",
      admin.sid,
      `/api/v1/students/${student.id}`,
      { version: 1, fullName: "Stale Write" },
    );
    expect(stale.status).toBe(409);

    const deactivated = await fx.postWithCsrf(
      admin.sid,
      `/api/v1/students/${student.id}/deactivate`,
      {},
    );
    expect(deactivated.status).toBe(200);
    expect((deactivated.body as SuccessEnvelope<Student>).data.status).toBe(
      "inactive",
    );

    const history = await fx.authed(
      request(server()).get(`/api/v1/students/${student.id}/enrollments`),
      admin.sid,
    );
    expect(history.status).toBe(200);
    const items = (history.body as SuccessEnvelope<EnrollmentList>).data.items;
    expect(items).toHaveLength(1);
    expect(items[0]?.status).toBe("active");

    const reactivated = await fx.postWithCsrf(
      admin.sid,
      `/api/v1/students/${student.id}/reactivate`,
      {},
    );
    expect((reactivated.body as SuccessEnvelope<Student>).data.status).toBe(
      "active",
    );

    const notFound = await fx.authed(
      request(server()).get("/api/v1/students/not-a-uuid"),
      admin.sid,
    );
    expect(notFound.status).toBe(404);
  });

  it("restricts a teacher to the students of their assigned sections", async () => {
    const admin = await fx.registerAdmin("students-teacher");
    const structure = await createStructure(admin.sid, `T${fx.runId}`);

    const inScope = await fx.postWithCsrf(admin.sid, "/api/v1/students", {
      fullName: "In Scope Student",
      enrollment: {
        academicYearId: structure.yearId,
        classId: structure.classAId,
        sectionId: structure.sectionAId,
        rollNo: 1,
      },
    });
    const outOfScope = await fx.postWithCsrf(admin.sid, "/api/v1/students", {
      fullName: "Out Of Scope Student",
      enrollment: {
        academicYearId: structure.yearId,
        classId: structure.classBId,
        sectionId: structure.sectionBId,
        rollNo: 1,
      },
    });
    const inScopeId = (inScope.body as SuccessEnvelope<Student>).data.id;
    const outOfScopeId = (outOfScope.body as SuccessEnvelope<Student>).data.id;

    const teacher = await fx.registerPlainUser("student-teacher");
    await fx.ownerRun(
      { schoolId: admin.schoolId, userId: teacher.userId },
      `INSERT INTO school_memberships (school_id, user_id, role)
       VALUES ($1, $2, 'teacher')`,
      [admin.schoolId, teacher.userId],
    );
    const teacherSid = await fx.loginAs(teacher.email, teacher.password);
    await fx.postWithCsrf(teacherSid, "/api/v1/auth/active-school", {
      schoolId: admin.schoolId,
    });

    // No teacher profile yet → the list is empty and detail answers 404.
    const beforeProfile = await fx.authed(
      request(server()).get("/api/v1/students"),
      teacherSid,
    );
    expect(beforeProfile.status).toBe(200);
    expect(
      (beforeProfile.body as SuccessEnvelope<StudentList>).data.totalItems,
    ).toBe(0);
    const hidden = await fx.authed(
      request(server()).get(`/api/v1/students/${inScopeId}`),
      teacherSid,
    );
    expect(hidden.status).toBe(404);

    // Link a teacher profile to the login account (owner fixture) and assign
    // only class A / section A.
    await fx.ownerRun(
      { schoolId: admin.schoolId, userId: admin.userId },
      `INSERT INTO teachers (school_id, employee_code, full_name, user_id)
       VALUES ($1, 'EMP-T1', 'Scoped Teacher', $2)`,
      [admin.schoolId, teacher.userId],
    );
    await fx.ownerRun(
      { schoolId: admin.schoolId, userId: admin.userId },
      `INSERT INTO teacher_assignments (school_id, teacher_id, academic_year_id, class_id, section_id)
       SELECT $1, t.id, $2, $3, $4 FROM teachers t WHERE t.user_id = $5`,
      [
        admin.schoolId,
        structure.yearId,
        structure.classAId,
        structure.sectionAId,
        teacher.userId,
      ],
    );

    const list = await fx.authed(
      request(server()).get("/api/v1/students?pageSize=100"),
      teacherSid,
    );
    expect(list.status).toBe(200);
    const listData = (list.body as SuccessEnvelope<StudentList>).data;
    expect(listData.items.map((s) => s.id)).toEqual([inScopeId]);

    const detail = await fx.authed(
      request(server()).get(`/api/v1/students/${inScopeId}`),
      teacherSid,
    );
    expect(detail.status).toBe(200);
    const denied = await fx.authed(
      request(server()).get(`/api/v1/students/${outOfScopeId}`),
      teacherSid,
    );
    expect(denied.status).toBe(404);

    // Teachers cannot write students.
    const write = await fx.postWithCsrf(teacherSid, "/api/v1/students", {
      fullName: "Not Allowed",
    });
    expect(write.status).toBe(403);
  });

  it("isolates tenants: a foreign student id answers 404 and lists never leak", async () => {
    const adminA = await fx.registerAdmin("students-tenant-a");
    const adminB = await fx.registerAdmin("students-tenant-b");

    const created = await fx.postWithCsrf(adminA.sid, "/api/v1/students", {
      fullName: "Tenant A Student",
    });
    const studentA = (created.body as SuccessEnvelope<Student>).data;

    const listB = await fx.authed(
      request(server()).get("/api/v1/students"),
      adminB.sid,
    );
    expect((listB.body as SuccessEnvelope<StudentList>).data.totalItems).toBe(
      0,
    );

    const detailB = await fx.authed(
      request(server()).get(`/api/v1/students/${studentA.id}`),
      adminB.sid,
    );
    expect(detailB.status).toBe(404);

    const patchB = await fx.sendWithCsrf(
      "patch",
      adminB.sid,
      `/api/v1/students/${studentA.id}`,
      { version: 1, fullName: "Hijacked" },
    );
    expect(patchB.status).toBe(404);
  });
});
