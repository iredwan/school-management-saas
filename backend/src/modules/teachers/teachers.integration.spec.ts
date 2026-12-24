import request from "supertest";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ErrorEnvelope, FileAsset, SuccessEnvelope } from "@sms/contracts";
import type {
  Student,
  StudentList,
  Teacher,
  TeacherAssignmentList,
  TeacherList,
} from "@sms/contracts";
import { P5Fixture } from "../../test-support/fixture.js";

// P8-05/P8-04 integration: teacher profiles, the optional login link,
// assignments (create/list/remove, duplicate → 409) and the assignment gate
// that restricts what the linked teacher login may see. Also the teacher
// photo link (cross-tenant file rejected).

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
  classAId: string;
  classBId: string;
  sectionAId: string;
  sectionBId: string;
  subjectId: string;
}

async function createStructure(sid: string, label: string): Promise<Structure> {
  const year = await fx.postWithCsrf(sid, "/api/v1/academic-years", {
    name: `Year ${label}`,
    startsOn: "2026-01-01",
    endsOn: "2026-12-31",
  });
  const classA = await fx.postWithCsrf(sid, "/api/v1/classes", {
    name: `Class 6 ${label}`,
    code: `C6${label}`,
  });
  const classB = await fx.postWithCsrf(sid, "/api/v1/classes", {
    name: `Class 7 ${label}`,
    code: `C7${label}`,
  });
  const classAId = (classA.body as SuccessEnvelope<{ id: string }>).data.id;
  const classBId = (classB.body as SuccessEnvelope<{ id: string }>).data.id;
  const sectionA = await fx.postWithCsrf(sid, "/api/v1/sections", {
    classId: classAId,
    name: "A",
    capacity: 40,
  });
  const sectionB = await fx.postWithCsrf(sid, "/api/v1/sections", {
    classId: classBId,
    name: "B",
    capacity: 40,
  });
  const subject = await fx.postWithCsrf(sid, "/api/v1/subjects", {
    name: `Mathematics ${label}`,
    code: `M${label}`,
  });
  return {
    yearId: (year.body as SuccessEnvelope<{ id: string }>).data.id,
    classAId,
    classBId,
    sectionAId: (sectionA.body as SuccessEnvelope<{ id: string }>).data.id,
    sectionBId: (sectionB.body as SuccessEnvelope<{ id: string }>).data.id,
    subjectId: (subject.body as SuccessEnvelope<{ id: string }>).data.id,
  };
}

describe("P8-05: teachers API + assignments", () => {
  it("creates, lists, updates and deactivates teacher profiles", async () => {
    const admin = await fx.registerAdmin("teachers-a");

    const created = await fx.postWithCsrf(admin.sid, "/api/v1/teachers", {
      employeeCode: "emp-001",
      fullName: "Head Teacher",
      phone: "01711111111",
      email: `teacher-${fx.runId}@example.test`,
      joinedOn: "2025-04-01",
    });
    expect(created.status).toBe(201);
    const teacher = (created.body as SuccessEnvelope<Teacher>).data;
    expect(teacher).toMatchObject({
      employeeCode: "EMP-001",
      fullName: "Head Teacher",
      status: "active",
      version: 1,
      activeAssignments: 0,
    });

    const duplicate = await fx.postWithCsrf(admin.sid, "/api/v1/teachers", {
      employeeCode: "EMP-001",
      fullName: "Second Teacher",
    });
    expect(duplicate.status).toBe(422);
    expect(
      (duplicate.body as ErrorEnvelope).error.fieldErrors?.employeeCode,
    ).toBeTruthy();

    const second = await fx.postWithCsrf(admin.sid, "/api/v1/teachers", {
      employeeCode: "EMP-002",
      fullName: "Assistant Teacher",
      joinedOn: "2026-02-01",
    });
    expect(second.status).toBe(201);

    // Listing: search + filter + sort + page.
    const list = await fx.authed(
      request(server()).get(
        "/api/v1/teachers?search=teacher&sortBy=fullName&sortOrder=desc&status=active&pageSize=10",
      ),
      admin.sid,
    );
    expect(list.status).toBe(200);
    const listData = (list.body as SuccessEnvelope<TeacherList>).data;
    expect(listData.totalItems).toBe(2);
    expect(listData.items[0]?.fullName).toBe("Head Teacher");

    // Update with optimistic version.
    const updated = await fx.sendWithCsrf(
      "patch",
      admin.sid,
      `/api/v1/teachers/${teacher.id}`,
      { version: 1, fullName: "Senior Teacher", phone: "01822222222" },
    );
    expect(updated.status).toBe(200);
    expect((updated.body as SuccessEnvelope<Teacher>).data).toMatchObject({
      fullName: "Senior Teacher",
      version: 2,
    });

    const stale = await fx.sendWithCsrf(
      "patch",
      admin.sid,
      `/api/v1/teachers/${teacher.id}`,
      { version: 1, fullName: "Stale" },
    );
    expect(stale.status).toBe(409);

    // Deactivate → inactive; reactivate → active.
    const deactivated = await fx.postWithCsrf(
      admin.sid,
      `/api/v1/teachers/${teacher.id}/deactivate`,
      {},
    );
    expect(deactivated.status).toBe(200);
    expect((deactivated.body as SuccessEnvelope<Teacher>).data.status).toBe(
      "inactive",
    );
    const reactivated = await fx.postWithCsrf(
      admin.sid,
      `/api/v1/teachers/${teacher.id}/reactivate`,
      {},
    );
    expect((reactivated.body as SuccessEnvelope<Teacher>).data.status).toBe(
      "active",
    );
  });

  it("manages assignments and gates what the linked teacher login sees", async () => {
    const admin = await fx.registerAdmin("teachers-assign");
    const structure = await createStructure(admin.sid, `T${fx.runId}`);

    // Students in two different sections.
    const inScope = await fx.postWithCsrf(admin.sid, "/api/v1/students", {
      fullName: "Assigned Student",
      enrollment: {
        academicYearId: structure.yearId,
        classId: structure.classAId,
        sectionId: structure.sectionAId,
        rollNo: 1,
      },
    });
    const outOfScope = await fx.postWithCsrf(admin.sid, "/api/v1/students", {
      fullName: "Other Section Student",
      enrollment: {
        academicYearId: structure.yearId,
        classId: structure.classBId,
        sectionId: structure.sectionBId,
        rollNo: 1,
      },
    });
    const inScopeId = (inScope.body as SuccessEnvelope<Student>).data.id;
    const outOfScopeId = (outOfScope.body as SuccessEnvelope<Student>).data.id;

    // A teacher login linked to a teacher profile created through the API.
    const teacherUser = await fx.registerPlainUser("assign-teacher");
    await fx.ownerRun(
      { schoolId: admin.schoolId, userId: teacherUser.userId },
      `INSERT INTO school_memberships (school_id, user_id, role)
       VALUES ($1, $2, 'teacher')`,
      [admin.schoolId, teacherUser.userId],
    );
    const teacherSid = await fx.loginAs(
      teacherUser.email,
      teacherUser.password,
    );
    await fx.postWithCsrf(teacherSid, "/api/v1/auth/active-school", {
      schoolId: admin.schoolId,
    });

    // Before any assignment: no students visible.
    const before = await fx.authed(
      request(server()).get("/api/v1/students"),
      teacherSid,
    );
    expect((before.body as SuccessEnvelope<StudentList>).data.totalItems).toBe(
      0,
    );

    const created = await fx.postWithCsrf(admin.sid, "/api/v1/teachers", {
      employeeCode: "EMP-T1",
      fullName: "Assigned Teacher",
      userId: teacherUser.userId,
    });
    expect(created.status).toBe(201);
    const teacher = (created.body as SuccessEnvelope<Teacher>).data;
    expect(teacher.userId).toBe(teacherUser.userId);

    // Linking the same login account twice → 422 fieldErrors.userId.
    const duplicateLink = await fx.postWithCsrf(admin.sid, "/api/v1/teachers", {
      employeeCode: "EMP-T2",
      fullName: "Another Teacher",
      userId: teacherUser.userId,
    });
    expect(duplicateLink.status).toBe(422);
    expect(
      (duplicateLink.body as ErrorEnvelope).error.fieldErrors?.userId,
    ).toBeTruthy();

    // Non-member user id → 422.
    const outsider = await fx.registerPlainUser("outsider-teacher");
    const badUser = await fx.postWithCsrf(admin.sid, "/api/v1/teachers", {
      employeeCode: "EMP-T3",
      fullName: "Outsider Teacher",
      userId: outsider.userId,
    });
    expect(badUser.status).toBe(422);

    // Create the assignment for class A / section A only.
    const assigned = await fx.postWithCsrf(
      admin.sid,
      `/api/v1/teachers/${teacher.id}/assignments`,
      {
        academicYearId: structure.yearId,
        classId: structure.classAId,
        sectionId: structure.sectionAId,
        subjectId: structure.subjectId,
        isClassTeacher: true,
      },
    );
    expect(assigned.status).toBe(200);
    const items = (assigned.body as SuccessEnvelope<TeacherAssignmentList>).data
      .items;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      classId: structure.classAId,
      sectionId: structure.sectionAId,
      subjectId: structure.subjectId,
      isClassTeacher: true,
      isActive: true,
    });

    // Duplicate assignment → 409.
    const duplicate = await fx.postWithCsrf(
      admin.sid,
      `/api/v1/teachers/${teacher.id}/assignments`,
      {
        academicYearId: structure.yearId,
        classId: structure.classAId,
        sectionId: structure.sectionAId,
        subjectId: structure.subjectId,
      },
    );
    expect(duplicate.status).toBe(409);

    // Section of another class → 422.
    const wrongSection = await fx.postWithCsrf(
      admin.sid,
      `/api/v1/teachers/${teacher.id}/assignments`,
      {
        academicYearId: structure.yearId,
        classId: structure.classAId,
        sectionId: structure.sectionBId,
      },
    );
    expect(wrongSection.status).toBe(422);

    // Teacher scope now contains only the assigned section's student.
    const visible = await fx.authed(
      request(server()).get("/api/v1/students?pageSize=100"),
      teacherSid,
    );
    expect(
      (visible.body as SuccessEnvelope<StudentList>).data.items.map(
        (s) => s.id,
      ),
    ).toEqual([inScopeId]);

    const hidden = await fx.authed(
      request(server()).get(`/api/v1/students/${outOfScopeId}`),
      teacherSid,
    );
    expect(hidden.status).toBe(404);

    // Removing the assignment closes the access again.
    const assignmentId = items[0]?.id ?? "";
    const removed = await fx.sendWithCsrf(
      "delete",
      admin.sid,
      `/api/v1/teachers/${teacher.id}/assignments/${assignmentId}`,
    );
    expect(removed.status).toBe(200);
    expect(
      (removed.body as SuccessEnvelope<TeacherAssignmentList>).data.items,
    ).toHaveLength(0);
    const afterRemoval = await fx.authed(
      request(server()).get("/api/v1/students"),
      teacherSid,
    );
    expect(
      (afterRemoval.body as SuccessEnvelope<StudentList>).data.totalItems,
    ).toBe(0);

    // Deactivating a teacher closes active assignments and keeps the rows.
    await fx.postWithCsrf(
      admin.sid,
      `/api/v1/teachers/${teacher.id}/assignments`,
      {
        academicYearId: structure.yearId,
        classId: structure.classBId,
        sectionId: structure.sectionBId,
      },
    );
    const deactivated = await fx.postWithCsrf(
      admin.sid,
      `/api/v1/teachers/${teacher.id}/deactivate`,
      {},
    );
    expect(deactivated.status).toBe(200);
    expect(
      (deactivated.body as SuccessEnvelope<Teacher>).data.activeAssignments,
    ).toBe(0);
    const assignments = await fx.authed(
      request(server()).get(`/api/v1/teachers/${teacher.id}/assignments`),
      admin.sid,
    );
    const list = (assignments.body as SuccessEnvelope<TeacherAssignmentList>)
      .data.items;
    expect(list).toHaveLength(1);
    expect(list[0]?.isActive).toBe(false);
  });

  it("links a teacher photo and rejects another tenant's file", async () => {
    const adminA = await fx.registerAdmin("teachers-photo-a");
    const adminB = await fx.registerAdmin("teachers-photo-b");

    const teacher = await fx.postWithCsrf(adminA.sid, "/api/v1/teachers", {
      employeeCode: "PHOTO-1",
      fullName: "Photo Teacher",
    });
    const teacherId = (teacher.body as SuccessEnvelope<Teacher>).data.id;

    const png = await sharp({
      create: {
        width: 160,
        height: 160,
        channels: 3,
        background: { r: 10, g: 90, b: 180 },
      },
    })
      .png()
      .toBuffer();
    const uploaded = await request(server())
      .post("/api/v1/files")
      .set("Cookie", `sms_csrf=${fx.csrfValue}; sms_sid=${adminA.sid}`)
      .set("X-CSRF-Token", fx.csrfValue)
      .set("X-Forwarded-For", fx.nextIp())
      .field("kind", "profile_photo")
      .attach("file", png, {
        filename: "teacher.png",
        contentType: "image/png",
      });
    expect(uploaded.status).toBe(201);
    const file = (uploaded.body as SuccessEnvelope<FileAsset>).data;

    const linked = await fx.postWithCsrf(
      adminA.sid,
      `/api/v1/teachers/${teacherId}/photo`,
      { fileId: file.id },
    );
    expect(linked.status).toBe(200);
    expect((linked.body as SuccessEnvelope<Teacher>).data.photoFileId).toBe(
      file.id,
    );

    const foreignTeacher = await fx.postWithCsrf(
      adminB.sid,
      "/api/v1/teachers",
      {
        employeeCode: "PHOTO-2",
        fullName: "Foreign Teacher",
      },
    );
    const foreignId = (foreignTeacher.body as SuccessEnvelope<Teacher>).data.id;
    const crossTenant = await fx.postWithCsrf(
      adminB.sid,
      `/api/v1/teachers/${foreignId}/photo`,
      { fileId: file.id },
    );
    expect(crossTenant.status).toBe(404);
  });

  it("isolates teacher data between tenants", async () => {
    const adminA = await fx.registerAdmin("teachers-tenant-a");
    const adminB = await fx.registerAdmin("teachers-tenant-b");

    const created = await fx.postWithCsrf(adminA.sid, "/api/v1/teachers", {
      employeeCode: "TENANT-1",
      fullName: "Tenant A Teacher",
    });
    const teacherId = (created.body as SuccessEnvelope<Teacher>).data.id;

    const listB = await fx.authed(
      request(server()).get("/api/v1/teachers"),
      adminB.sid,
    );
    expect((listB.body as SuccessEnvelope<TeacherList>).data.totalItems).toBe(
      0,
    );
    const detailB = await fx.authed(
      request(server()).get(`/api/v1/teachers/${teacherId}`),
      adminB.sid,
    );
    expect(detailB.status).toBe(404);
  });
});
