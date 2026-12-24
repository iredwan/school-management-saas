import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ErrorEnvelope, SuccessEnvelope } from "@sms/contracts";
import type {
  AcademicYear,
  AcademicYearList,
  Class,
  ClassList,
  ClassSubjectList,
  Section,
  SectionList,
  Subject,
  SubjectList,
} from "@sms/contracts";
import { P5Fixture } from "../../test-support/fixture.js";

// P7-02 integration: academic structure CRUD through the full AppModule
// pipeline (RLS as sms_app): session-derived tenant, permission keys
// (read = any member, write = School Admin), deactivate-not-delete,
// referenced-record protection, set-current-year and audit events.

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

describe("P7-02: academic years", () => {
  it("creates, lists, updates and rejects overlapping ranges with fieldErrors", async () => {
    const admin = await fx.registerAdmin("years");

    const created = await fx.postWithCsrf(admin.sid, "/api/v1/academic-years", {
      name: "2026",
      startsOn: "2026-01-01",
      endsOn: "2026-12-31",
    });
    expect(created.status).toBe(201);
    const year = (created.body as SuccessEnvelope<AcademicYear>).data;
    expect(year).toMatchObject({
      name: "2026",
      startsOn: "2026-01-01",
      endsOn: "2026-12-31",
      status: "planned",
      isCurrent: false,
      isReferenced: false,
    });

    // Overlapping range → 422 with a field error on startsOn (US-010).
    const overlap = await fx.postWithCsrf(admin.sid, "/api/v1/academic-years", {
      name: "2026-B",
      startsOn: "2026-12-15",
      endsOn: "2027-06-30",
    });
    expect(overlap.status).toBe(422);
    const overlapError = (overlap.body as ErrorEnvelope).error;
    expect(overlapError.code).toBe("VALIDATION_ERROR");
    expect(overlapError.fieldErrors?.startsOn).toBeTruthy();

    // Duplicate name → 422 on the name field.
    const duplicate = await fx.postWithCsrf(
      admin.sid,
      "/api/v1/academic-years",
      { name: "2026", startsOn: "2030-01-01", endsOn: "2030-12-31" },
    );
    expect(duplicate.status).toBe(422);
    expect(
      (duplicate.body as ErrorEnvelope).error.fieldErrors?.name,
    ).toBeTruthy();

    // startsOn must be before endsOn (client schema + server merge check).
    const backwards = await fx.postWithCsrf(
      admin.sid,
      "/api/v1/academic-years",
      { name: "Backwards", startsOn: "2028-12-31", endsOn: "2028-01-01" },
    );
    expect(backwards.status).toBe(422);

    // Update name + dates.
    const updated = await fx.sendWithCsrf(
      "patch",
      admin.sid,
      `/api/v1/academic-years/${year.id}`,
      { name: "2026 (revised)", endsOn: "2027-01-15" },
    );
    expect(updated.status).toBe(200);
    expect((updated.body as SuccessEnvelope<AcademicYear>).data).toMatchObject({
      name: "2026 (revised)",
      endsOn: "2027-01-15",
    });

    // Updating only the start date past the stored end date → 422.
    const invalidPatch = await fx.sendWithCsrf(
      "patch",
      admin.sid,
      `/api/v1/academic-years/${year.id}`,
      { startsOn: "2027-06-01" },
    );
    expect(invalidPatch.status).toBe(422);
    expect(
      (invalidPatch.body as ErrorEnvelope).error.fieldErrors?.endsOn,
    ).toBeTruthy();

    const list = await fx.authed(
      request(server()).get("/api/v1/academic-years?sortBy=startsOn"),
      admin.sid,
    );
    expect(list.status).toBe(200);
    const page = (list.body as SuccessEnvelope<AcademicYearList>).data;
    expect(page.totalItems).toBe(1);
    expect(page.items[0]?.id).toBe(year.id);
    expect(page.page).toBe(1);
    expect(page.pageSize).toBe(25);
  });

  it("keeps exactly one current year and refuses deleting it", async () => {
    const admin = await fx.registerAdmin("years-current");
    const first = await fx.postWithCsrf(admin.sid, "/api/v1/academic-years", {
      name: "2026",
      startsOn: "2026-01-01",
      endsOn: "2026-12-31",
    });
    const firstId = (first.body as SuccessEnvelope<AcademicYear>).data.id;
    const second = await fx.postWithCsrf(admin.sid, "/api/v1/academic-years", {
      name: "2027",
      startsOn: "2027-01-01",
      endsOn: "2027-12-31",
    });
    const secondId = (second.body as SuccessEnvelope<AcademicYear>).data.id;

    const setFirst = await fx.postWithCsrf(
      admin.sid,
      `/api/v1/academic-years/${firstId}/set-current`,
      {},
    );
    expect(setFirst.status).toBe(200);
    expect((setFirst.body as SuccessEnvelope<AcademicYear>).data).toMatchObject(
      { id: firstId, isCurrent: true, status: "active", isReferenced: true },
    );

    // Setting the other year current clears the previous one (partial unique).
    const setSecond = await fx.postWithCsrf(
      admin.sid,
      `/api/v1/academic-years/${secondId}/set-current`,
      {},
    );
    expect(setSecond.status).toBe(200);

    const list = await fx.authed(
      request(server()).get("/api/v1/academic-years"),
      admin.sid,
    );
    const years = (list.body as SuccessEnvelope<AcademicYearList>).data.items;
    expect(
      years.filter((year) => year.isCurrent).map((year) => year.id),
    ).toEqual([secondId]);
    expect(years.find((year) => year.id === firstId)?.isCurrent).toBe(false);

    // The current year cannot be deleted (deactivate / set another first).
    const deleteCurrent = await fx.sendWithCsrf(
      "delete",
      admin.sid,
      `/api/v1/academic-years/${secondId}`,
    );
    expect(deleteCurrent.status).toBe(409);
    expect((deleteCurrent.body as ErrorEnvelope).error.code).toBe("CONFLICT");

    // A non-current, unreferenced year can be deleted.
    const deleteOther = await fx.sendWithCsrf(
      "delete",
      admin.sid,
      `/api/v1/academic-years/${firstId}`,
    );
    expect(deleteOther.status).toBe(200);
    expect((deleteOther.body as SuccessEnvelope<AcademicYear>).data.id).toBe(
      firstId,
    );

    const audit = await fx.ownerRun(
      { platformMode: true },
      `SELECT action FROM audit_logs
       WHERE school_id = $1 AND action LIKE 'academic_year.%'
       ORDER BY created_at`,
      [admin.schoolId],
    );
    expect(audit.rows.map((row) => row.action)).toEqual([
      "academic_year.created",
      "academic_year.created",
      "academic_year.set_current",
      "academic_year.set_current",
      "academic_year.deleted",
    ]);
  });
});

describe("P7-02: classes, sections, subjects and referenced-record protection", () => {
  it("supports the full create → deactivate → delete flow with protection", async () => {
    const admin = await fx.registerAdmin("classes");

    const classRes = await fx.postWithCsrf(admin.sid, "/api/v1/classes", {
      name: "Class 6",
      code: "c6",
      sortOrder: 10,
    });
    expect(classRes.status).toBe(201);
    const cls = (classRes.body as SuccessEnvelope<Class>).data;
    expect(cls).toMatchObject({
      name: "Class 6",
      code: "C6",
      sortOrder: 10,
      isActive: true,
      isReferenced: false,
    });

    const duplicateCode = await fx.postWithCsrf(admin.sid, "/api/v1/classes", {
      name: "Class Six",
      code: "C6",
    });
    expect(duplicateCode.status).toBe(422);
    expect(
      (duplicateCode.body as ErrorEnvelope).error.fieldErrors?.code,
    ).toBeTruthy();

    // Section inside the class.
    const sectionRes = await fx.postWithCsrf(admin.sid, "/api/v1/sections", {
      classId: cls.id,
      name: "A",
      capacity: 40,
    });
    expect(sectionRes.status).toBe(201);
    const section = (sectionRes.body as SuccessEnvelope<Section>).data;
    expect(section).toMatchObject({
      classId: cls.id,
      className: "Class 6",
      name: "A",
      capacity: 40,
      isActive: true,
      isReferenced: false,
    });

    // The class is now referenced: delete is refused (deactivate instead).
    const deleteReferenced = await fx.sendWithCsrf(
      "delete",
      admin.sid,
      `/api/v1/classes/${cls.id}`,
    );
    expect(deleteReferenced.status).toBe(409);
    expect((deleteReferenced.body as ErrorEnvelope).error.code).toBe(
      "CONFLICT",
    );

    const referencedClass = await fx.authed(
      request(server()).get(`/api/v1/classes/${cls.id}`),
      admin.sid,
    );
    expect(
      (referencedClass.body as SuccessEnvelope<Class>).data.isReferenced,
    ).toBe(true);

    // Deactivate (not delete) is the supported path.
    const deactivated = await fx.sendWithCsrf(
      "patch",
      admin.sid,
      `/api/v1/classes/${cls.id}`,
      { isActive: false },
    );
    expect(deactivated.status).toBe(200);
    expect((deactivated.body as SuccessEnvelope<Class>).data.isActive).toBe(
      false,
    );

    // Sections list shows the class name and can be filtered by class.
    const sections = await fx.authed(
      request(server()).get(`/api/v1/sections?classId=${cls.id}`),
      admin.sid,
    );
    expect(sections.status).toBe(200);
    const sectionPage = (sections.body as SuccessEnvelope<SectionList>).data;
    expect(sectionPage.totalItems).toBe(1);
    expect(sectionPage.items[0]?.className).toBe("Class 6");

    // A negative / zero capacity is rejected by the contract.
    const badCapacity = await fx.postWithCsrf(admin.sid, "/api/v1/sections", {
      classId: cls.id,
      name: "B",
      capacity: 0,
    });
    expect(badCapacity.status).toBe(422);

    // Duplicate section name in the same class → 422 on name.
    const duplicateSection = await fx.postWithCsrf(
      admin.sid,
      "/api/v1/sections",
      { classId: cls.id, name: "A" },
    );
    expect(duplicateSection.status).toBe(422);
    expect(
      (duplicateSection.body as ErrorEnvelope).error.fieldErrors?.name,
    ).toBeTruthy();

    // Subject + link.
    const subjectRes = await fx.postWithCsrf(admin.sid, "/api/v1/subjects", {
      name: "Mathematics",
      code: "math",
    });
    expect(subjectRes.status).toBe(201);
    const subject = (subjectRes.body as SuccessEnvelope<Subject>).data;
    expect(subject.code).toBe("MATH");

    const linked = await fx.postWithCsrf(
      admin.sid,
      `/api/v1/classes/${cls.id}/subjects`,
      { subjectId: subject.id },
    );
    expect(linked.status).toBe(200);
    expect(
      (linked.body as SuccessEnvelope<ClassSubjectList>).data.items.map(
        (item) => item.id,
      ),
    ).toEqual([subject.id]);

    // Duplicate link → 409.
    const duplicateLink = await fx.postWithCsrf(
      admin.sid,
      `/api/v1/classes/${cls.id}/subjects`,
      { subjectId: subject.id },
    );
    expect(duplicateLink.status).toBe(409);

    // A referenced subject cannot be deleted either.
    const deleteSubject = await fx.sendWithCsrf(
      "delete",
      admin.sid,
      `/api/v1/subjects/${subject.id}`,
    );
    expect(deleteSubject.status).toBe(409);

    // Unlink, then the subject (unreferenced) can be deleted.
    const unlinked = await fx.sendWithCsrf(
      "delete",
      admin.sid,
      `/api/v1/classes/${cls.id}/subjects/${subject.id}`,
    );
    expect(unlinked.status).toBe(200);
    expect(
      (unlinked.body as SuccessEnvelope<ClassSubjectList>).data.items,
    ).toEqual([]);

    const deleteSubjectAfter = await fx.sendWithCsrf(
      "delete",
      admin.sid,
      `/api/v1/subjects/${subject.id}`,
    );
    expect(deleteSubjectAfter.status).toBe(200);

    // Delete the section, then the class is unreferenced and deletable.
    const deleteSection = await fx.sendWithCsrf(
      "delete",
      admin.sid,
      `/api/v1/sections/${section.id}`,
    );
    expect(deleteSection.status).toBe(200);

    const deleteClass = await fx.sendWithCsrf(
      "delete",
      admin.sid,
      `/api/v1/classes/${cls.id}`,
    );
    expect(deleteClass.status).toBe(200);

    const audit = await fx.ownerRun(
      { platformMode: true },
      `SELECT action, count(*)::int AS n FROM audit_logs
       WHERE school_id = $1
         AND action IN ('class.created', 'class.updated', 'class.deleted',
                        'section.created', 'section.deleted',
                        'subject.created', 'subject.deleted',
                        'class.subject_assigned', 'class.subject_removed')
       GROUP BY action ORDER BY action`,
      [admin.schoolId],
    );
    const counts = Object.fromEntries(
      audit.rows.map((row) => [row.action as string, row.n as number]),
    );
    expect(counts).toEqual({
      "class.created": 1,
      "class.deleted": 1,
      "class.subject_assigned": 1,
      "class.subject_removed": 1,
      "class.updated": 1,
      "section.created": 1,
      "section.deleted": 1,
      "subject.created": 1,
      "subject.deleted": 1,
    });
  });

  it("searches, filters, sorts and paginates the lists", async () => {
    const admin = await fx.registerAdmin("lists");
    for (const [name, code, order] of [
      ["Class 8", "C8", 30],
      ["Class 6", "C6", 10],
      ["Class 7", "C7", 20],
    ] as const) {
      const res = await fx.postWithCsrf(admin.sid, "/api/v1/classes", {
        name,
        code,
        sortOrder: order,
      });
      expect(res.status).toBe(201);
    }
    const subjects = await fx.postWithCsrf(admin.sid, "/api/v1/subjects", {
      name: "Bangla",
      code: "BAN",
    });
    expect(subjects.status).toBe(201);
    const english = await fx.postWithCsrf(admin.sid, "/api/v1/subjects", {
      name: "English",
      code: "ENG",
    });
    expect(english.status).toBe(201);

    const sorted = await fx.authed(
      request(server()).get(
        "/api/v1/classes?sortBy=sortOrder&sortOrder=asc&pageSize=10",
      ),
      admin.sid,
    );
    const sortedPage = (sorted.body as SuccessEnvelope<ClassList>).data;
    expect(sortedPage.items.map((item) => item.code)).toEqual([
      "C6",
      "C7",
      "C8",
    ]);
    expect(sortedPage.totalPages).toBe(1);

    const searched = await fx.authed(
      request(server()).get("/api/v1/classes?search=Class%207"),
      admin.sid,
    );
    expect(
      (searched.body as SuccessEnvelope<ClassList>).data.items.map(
        (item) => item.code,
      ),
    ).toEqual(["C7"]);

    const paged = await fx.authed(
      request(server()).get(
        "/api/v1/classes?sortBy=code&sortOrder=asc&page=2&pageSize=10",
      ),
      admin.sid,
    );
    const pagedData = (paged.body as SuccessEnvelope<ClassList>).data;
    expect(pagedData.page).toBe(2);
    expect(pagedData.items).toEqual([]);
    expect(pagedData.totalItems).toBe(3);
    expect(pagedData.totalPages).toBe(1);

    const subjectSearch = await fx.authed(
      request(server()).get("/api/v1/subjects?search=eng&sortBy=code"),
      admin.sid,
    );
    expect(
      (subjectSearch.body as SuccessEnvelope<SubjectList>).data.items.map(
        (item) => item.code,
      ),
    ).toEqual(["ENG"]);

    // Unknown query parameters are rejected (strict schema).
    const unknown = await fx.authed(
      request(server()).get("/api/v1/classes?schoolId=abc"),
      admin.sid,
    );
    expect(unknown.status).toBe(422);
  });
});

describe("P7-02: tenant isolation and permissions", () => {
  it("never leaks another school's academic records (404 + empty lists)", async () => {
    const a = await fx.registerAdmin("tenant-a");
    const b = await fx.registerAdmin("tenant-b");

    const yearA = (
      (
        await fx.postWithCsrf(a.sid, "/api/v1/academic-years", {
          name: "2026",
          startsOn: "2026-01-01",
          endsOn: "2026-12-31",
        })
      ).body as SuccessEnvelope<AcademicYear>
    ).data;
    const classA = (
      (
        await fx.postWithCsrf(a.sid, "/api/v1/classes", {
          name: "Class 6",
          code: "C6",
        })
      ).body as SuccessEnvelope<Class>
    ).data;
    const sectionA = (
      (
        await fx.postWithCsrf(a.sid, "/api/v1/sections", {
          classId: classA.id,
          name: "A",
        })
      ).body as SuccessEnvelope<Section>
    ).data;
    const subjectA = (
      (
        await fx.postWithCsrf(a.sid, "/api/v1/subjects", {
          name: "Mathematics",
          code: "MATH",
        })
      ).body as SuccessEnvelope<Subject>
    ).data;

    // Cross-tenant reads → 404.
    for (const path of [
      `/api/v1/academic-years/${yearA.id}`,
      `/api/v1/classes/${classA.id}`,
      `/api/v1/sections/${sectionA.id}`,
      `/api/v1/subjects/${subjectA.id}`,
      `/api/v1/classes/${classA.id}/subjects`,
    ]) {
      const res = await fx.authed(request(server()).get(path), b.sid);
      expect(res.status, path).toBe(404);
      expect((res.body as ErrorEnvelope).error.code, path).toBe("NOT_FOUND");
    }

    // Cross-tenant writes → 404 (never 403, never a hint).
    for (const [method, path, body] of [
      ["patch", `/api/v1/academic-years/${yearA.id}`, { name: "Hijack" }],
      ["delete", `/api/v1/classes/${classA.id}`, undefined],
      ["patch", `/api/v1/sections/${sectionA.id}`, { name: "Hijack" }],
      ["patch", `/api/v1/subjects/${subjectA.id}`, { name: "Hijack" }],
    ] as const) {
      const res = await fx.sendWithCsrf(method, b.sid, path, body);
      expect(res.status, `${method} ${path}`).toBe(404);
    }

    // A section cannot be created inside another school's class.
    const crossSection = await fx.postWithCsrf(b.sid, "/api/v1/sections", {
      classId: classA.id,
      name: "Cross",
    });
    expect(crossSection.status).toBe(404);

    // Crossing an existing subject into another school's class → 404.
    const crossLink = await fx.postWithCsrf(
      b.sid,
      `/api/v1/classes/${classA.id}/subjects`,
      { subjectId: subjectA.id },
    );
    expect(crossLink.status).toBe(404);

    // B's lists stay empty.
    for (const resource of [
      "academic-years",
      "classes",
      "sections",
      "subjects",
    ]) {
      const res = await fx.authed(
        request(server()).get(`/api/v1/${resource}`),
        b.sid,
      );
      expect(res.status, resource).toBe(200);
      const data = res.body as SuccessEnvelope<{
        items: unknown[];
        totalItems: number;
      }>;
      expect(data.data.totalItems, resource).toBe(0);
    }

    // A's data is untouched.
    const check = await fx.authed(
      request(server()).get(`/api/v1/classes/${classA.id}`),
      a.sid,
    );
    expect(check.status).toBe(200);
    expect((check.body as SuccessEnvelope<Class>).data.name).toBe("Class 6");
  });

  it("lets any member read but only School Admin write", async () => {
    const admin = await fx.registerAdmin("perm");
    const teacher = await fx.registerPlainUser("perm-teacher");
    await fx.ownerRun(
      { schoolId: admin.schoolId, userId: teacher.userId },
      `INSERT INTO school_memberships (school_id, user_id, role)
       VALUES ($1, $2, 'teacher')`,
      [admin.schoolId, teacher.userId],
    );
    const teacherSid = await fx.loginAs(teacher.email, teacher.password);
    const switched = await fx.postWithCsrf(
      teacherSid,
      "/api/v1/auth/active-school",
      { schoolId: admin.schoolId },
    );
    expect(switched.status).toBe(200);

    const created = await fx.postWithCsrf(admin.sid, "/api/v1/classes", {
      name: "Class 6",
      code: "C6",
    });
    const cls = (created.body as SuccessEnvelope<Class>).data;

    // Reads are open to the teacher.
    for (const resource of [
      "academic-years",
      "classes",
      "sections",
      "subjects",
    ]) {
      const res = await fx.authed(
        request(server()).get(`/api/v1/${resource}`),
        teacherSid,
      );
      expect(res.status, resource).toBe(200);
    }
    const detail = await fx.authed(
      request(server()).get(`/api/v1/classes/${cls.id}`),
      teacherSid,
    );
    expect(detail.status).toBe(200);

    // Writes are School Admin only (users.manage).
    const attempts: Array<[string, string, unknown]> = [
      [
        "post",
        "/api/v1/academic-years",
        { name: "2026", startsOn: "2026-01-01", endsOn: "2026-12-31" },
      ],
      ["post", "/api/v1/classes", { name: "Class 7", code: "C7" }],
      ["patch", `/api/v1/classes/${cls.id}`, { name: "Renamed" }],
      ["delete", `/api/v1/classes/${cls.id}`, undefined],
      ["post", "/api/v1/sections", { classId: cls.id, name: "A" }],
      ["post", "/api/v1/subjects", { name: "Mathematics", code: "MATH" }],
    ];
    for (const [method, path, body] of attempts) {
      const res =
        method === "post"
          ? await fx.postWithCsrf(teacherSid, path, body)
          : await fx.sendWithCsrf(
              method as "patch" | "delete",
              teacherSid,
              path,
              body,
            );
      expect(res.status, `${method} ${path}`).toBe(403);
      expect((res.body as ErrorEnvelope).error.code).toBe("FORBIDDEN");
    }
  });
});
