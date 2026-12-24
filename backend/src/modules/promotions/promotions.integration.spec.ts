import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SuccessEnvelope } from "@sms/contracts";
import type {
  EnrollmentList,
  PromotionExecuteResult,
  PromotionPreview,
  Student,
} from "@sms/contracts";
import { P5Fixture } from "../../test-support/fixture.js";

// P8-07 integration: year-end promotion through the full AppModule pipeline —
// preview with per-student placement, single-transaction execute with an
// Idempotency-Key (repeat → replay, no duplicates), preserved history and a
// full rollback when any write fails.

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

interface PromotionFixture {
  adminSid: string;
  schoolId: string;
  userId: string;
  fromYearId: string;
  toYearId: string;
  fromClassId: string;
  fromSectionId: string;
  toClassId: string;
  toSectionId: string;
  students: Student[];
}

async function buildFixture(label: string): Promise<PromotionFixture> {
  const admin = await fx.registerAdmin(label);

  const fromYear = await fx.postWithCsrf(admin.sid, "/api/v1/academic-years", {
    name: `2026-${label}`,
    startsOn: "2026-01-01",
    endsOn: "2026-12-31",
  });
  const fromYearId = (fromYear.body as SuccessEnvelope<{ id: string }>).data.id;

  const toYear = await fx.postWithCsrf(admin.sid, "/api/v1/academic-years", {
    name: `2027-${label}`,
    startsOn: "2027-01-01",
    endsOn: "2027-12-31",
  });
  const toYearId = (toYear.body as SuccessEnvelope<{ id: string }>).data.id;

  const fromClass = await fx.postWithCsrf(admin.sid, "/api/v1/classes", {
    name: `Class 6 ${label}`,
    code: `C6${label}`,
  });
  const fromClassId = (fromClass.body as SuccessEnvelope<{ id: string }>).data
    .id;
  const fromSection = await fx.postWithCsrf(admin.sid, "/api/v1/sections", {
    classId: fromClassId,
    name: "A",
    capacity: 40,
  });
  const fromSectionId = (fromSection.body as SuccessEnvelope<{ id: string }>)
    .data.id;

  const toClass = await fx.postWithCsrf(admin.sid, "/api/v1/classes", {
    name: `Class 7 ${label}`,
    code: `C7${label}`,
  });
  const toClassId = (toClass.body as SuccessEnvelope<{ id: string }>).data.id;
  const toSection = await fx.postWithCsrf(admin.sid, "/api/v1/sections", {
    classId: toClassId,
    name: "A",
    capacity: 40,
  });
  const toSectionId = (toSection.body as SuccessEnvelope<{ id: string }>).data
    .id;

  const students: Student[] = [];
  for (const [index, name] of ["Promote Me", "Repeat Me"].entries()) {
    const created = await fx.postWithCsrf(admin.sid, "/api/v1/students", {
      fullName: name,
      enrollment: {
        academicYearId: fromYearId,
        classId: fromClassId,
        sectionId: fromSectionId,
        rollNo: index + 1,
      },
    });
    expect(created.status).toBe(201);
    students.push((created.body as SuccessEnvelope<Student>).data);
  }

  return {
    adminSid: admin.sid,
    schoolId: admin.schoolId,
    userId: admin.userId,
    fromYearId,
    toYearId,
    fromClassId,
    fromSectionId,
    toClassId,
    toSectionId,
    students,
  };
}

describe("P8-07: promotion preview + execute", () => {
  it("previews placement and executes once per idempotency key", async () => {
    const f = await buildFixture("a");
    const repeatStudent = f.students[1];

    const payload = {
      fromAcademicYearId: f.fromYearId,
      fromClassId: f.fromClassId,
      fromSectionId: f.fromSectionId,
      toAcademicYearId: f.toYearId,
      toClassId: f.toClassId,
      toSectionId: f.toSectionId,
      decisions: [{ studentId: repeatStudent?.id ?? "", repeat: true }],
    };

    const preview = await fx.postWithCsrf(
      f.adminSid,
      "/api/v1/promotions/preview",
      payload,
    );
    expect(preview.status).toBe(200);
    const previewData = (preview.body as SuccessEnvelope<PromotionPreview>)
      .data;
    expect(previewData.counts).toEqual({
      promoted: 1,
      repeated: 1,
      skipped: 0,
      error: 0,
    });
    const promoted = previewData.items.find(
      (item) => item.studentId === f.students[0]?.id,
    );
    expect(promoted).toMatchObject({
      outcome: "promoted",
      toClassId: f.toClassId,
      toSectionId: f.toSectionId,
      toRollNo: 1,
    });
    const repeated = previewData.items.find(
      (item) => item.studentId === repeatStudent?.id,
    );
    expect(repeated).toMatchObject({
      outcome: "repeated",
      toClassId: f.fromClassId,
      toSectionId: f.fromSectionId,
      toRollNo: 1,
    });

    // Execute requires the Idempotency-Key header (WF-02).
    const missingKey = await fx.postWithCsrf(
      f.adminSid,
      "/api/v1/promotions/execute",
      payload,
    );
    expect(missingKey.status).toBe(400);

    const execute = (): request.Test =>
      request(server())
        .post("/api/v1/promotions/execute")
        .set("Cookie", `sms_csrf=${fx.csrfValue}; sms_sid=${f.adminSid}`)
        .set("X-CSRF-Token", fx.csrfValue)
        .set("X-Forwarded-For", fx.nextIp())
        .set("Idempotency-Key", "promo-key-0001")
        .send(payload);

    const first = await execute();
    expect(first.status).toBe(200);
    const result = (first.body as SuccessEnvelope<PromotionExecuteResult>).data;
    expect(result.counts.promoted).toBe(1);
    expect(result.counts.repeated).toBe(1);
    expect(result.runId).toBeTruthy();
    const promotedItem = result.items.find(
      (item) => item.studentId === f.students[0]?.id,
    );
    expect(promotedItem?.toEnrollmentId).toBeTruthy();

    // The previous enrollments keep their rows and get a terminal status.
    const history = await fx.authed(
      request(server()).get(
        `/api/v1/students/${f.students[0]?.id ?? ""}/enrollments`,
      ),
      f.adminSid,
    );
    const enrollments = (history.body as SuccessEnvelope<EnrollmentList>).data
      .items;
    expect(enrollments).toHaveLength(2);
    const oldEnrollment = enrollments.find(
      (item) => item.enrollmentId === promotedItem?.fromEnrollmentId,
    );
    expect(oldEnrollment?.status).toBe("promoted");
    const newEnrollment = enrollments.find(
      (item) => item.enrollmentId === promotedItem?.toEnrollmentId,
    );
    expect(newEnrollment).toMatchObject({
      academicYearId: f.toYearId,
      classId: f.toClassId,
      sectionId: f.toSectionId,
      rollNo: 1,
      status: "active",
      promotedFromEnrollmentId: promotedItem?.fromEnrollmentId,
    });

    // Repeating with the same key replays the stored response — no duplicates.
    const replay = await execute();
    expect(replay.status).toBe(200);
    expect(
      (replay.body as SuccessEnvelope<PromotionExecuteResult>).data,
    ).toEqual(result);

    const historyAfterReplay = await fx.authed(
      request(server()).get(
        `/api/v1/students/${f.students[0]?.id ?? ""}/enrollments`,
      ),
      f.adminSid,
    );
    expect(
      (historyAfterReplay.body as SuccessEnvelope<EnrollmentList>).data.items,
    ).toHaveLength(2);

    const runs = await fx.ownerRun(
      { schoolId: f.schoolId, userId: f.userId },
      `SELECT count(*)::int AS count FROM promotion_runs WHERE school_id = $1`,
      [f.schoolId],
    );
    expect(runs.rows[0]).toEqual({ count: 1 });
  });

  it("rejects an invalid target and rolls every write back on failure", async () => {
    const f = await buildFixture("b");
    const payload = {
      fromAcademicYearId: f.fromYearId,
      fromClassId: f.fromClassId,
      fromSectionId: f.fromSectionId,
      toAcademicYearId: f.toYearId,
      toClassId: f.toClassId,
      toSectionId: f.toSectionId,
    };

    // Target year equal to the source year → 422 fieldErrors.
    const sameYear = await fx.postWithCsrf(
      f.adminSid,
      "/api/v1/promotions/preview",
      { ...payload, toAcademicYearId: f.fromYearId },
    );
    expect(sameYear.status).toBe(422);

    // Wrong section for the target class → 422.
    const wrongSection = await fx.postWithCsrf(
      f.adminSid,
      "/api/v1/promotions/preview",
      { ...payload, toSectionId: f.fromSectionId },
    );
    expect(wrongSection.status).toBe(422);

    // Force a write failure inside the execute transaction: a promotion run
    // with the same idempotency key already exists (unique index), so the run
    // insert fails and every student write must roll back.
    await fx.ownerRun(
      { schoolId: f.schoolId, userId: f.userId },
      `INSERT INTO promotion_runs
         (school_id, from_academic_year_id, to_academic_year_id, from_class_id,
          to_class_id, status, idempotency_key, created_by)
       VALUES ($1, $2, $3, $4, $5, 'executed', 'rollback-key-0001', $6)`,
      [
        f.schoolId,
        f.fromYearId,
        f.toYearId,
        f.fromClassId,
        f.toClassId,
        f.userId,
      ],
    );

    const failed = await request(server())
      .post("/api/v1/promotions/execute")
      .set("Cookie", `sms_csrf=${fx.csrfValue}; sms_sid=${f.adminSid}`)
      .set("X-CSRF-Token", fx.csrfValue)
      .set("X-Forwarded-For", fx.nextIp())
      .set("Idempotency-Key", "rollback-key-0001")
      .send(payload);
    expect(failed.status).toBe(409);

    // No enrollment was created in the target year and no old row changed.
    const history = await fx.authed(
      request(server()).get(
        `/api/v1/students/${f.students[0]?.id ?? ""}/enrollments`,
      ),
      f.adminSid,
    );
    const items = (history.body as SuccessEnvelope<EnrollmentList>).data.items;
    expect(items).toHaveLength(1);
    expect(items[0]?.status).toBe("active");

    const targetEnrollments = await fx.ownerRun(
      { schoolId: f.schoolId, userId: f.userId },
      `SELECT count(*)::int AS count FROM student_enrollments
       WHERE school_id = $1 AND academic_year_id = $2`,
      [f.schoolId, f.toYearId],
    );
    expect(targetEnrollments.rows[0]).toEqual({ count: 0 });

    const runItems = await fx.ownerRun(
      { schoolId: f.schoolId, userId: f.userId },
      `SELECT count(*)::int AS count FROM promotion_run_items WHERE school_id = $1`,
      [f.schoolId],
    );
    expect(runItems.rows[0]).toEqual({ count: 0 });
  });

  it("requires promotions.execute", async () => {
    const f = await buildFixture("c");
    const teacher = await fx.registerPlainUser("promotion-teacher");
    await fx.ownerRun(
      { schoolId: f.schoolId, userId: teacher.userId },
      `INSERT INTO school_memberships (school_id, user_id, role)
       VALUES ($1, $2, 'teacher')`,
      [f.schoolId, teacher.userId],
    );
    const teacherSid = await fx.loginAs(teacher.email, teacher.password);
    await fx.postWithCsrf(teacherSid, "/api/v1/auth/active-school", {
      schoolId: f.schoolId,
    });
    const denied = await fx.postWithCsrf(
      teacherSid,
      "/api/v1/promotions/preview",
      {
        fromAcademicYearId: f.fromYearId,
        fromClassId: f.fromClassId,
        toAcademicYearId: f.toYearId,
        toClassId: f.toClassId,
      },
    );
    expect(denied.status).toBe(403);
  });
});
