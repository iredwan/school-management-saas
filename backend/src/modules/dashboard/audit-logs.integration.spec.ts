import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AuditLogFeed, SuccessEnvelope } from "@sms/contracts";
import { P5Fixture } from "../../test-support/fixture.js";

// P12-04 integration: GET /audit-logs cursor + filters, scope rules (non-audit
// roles only see their own actions), own-access auditing and tenant isolation.

const fx = new P5Fixture();

beforeAll(async () => {
  await fx.start();
});

afterAll(async () => {
  await fx.stop();
});

function data<T>(res: request.Response): T {
  return (res.body as SuccessEnvelope<T>).data;
}

let adminSid = "";
let adminUserId = "";
let adminSchoolId = "";
let teacherSid = "";
let teacherUserId = "";
let otherSchoolId = "";
let otherUserId = "";

async function addTeacherMember(label: string): Promise<{
  sid: string;
  userId: string;
}> {
  const user = await fx.registerPlainUser(label);
  await fx.ownerRun(
    { schoolId: adminSchoolId, userId: user.userId },
    `INSERT INTO school_memberships (school_id, user_id, role)
     VALUES ($1, $2, 'teacher')`,
    [adminSchoolId, user.userId],
  );
  const sid = await fx.loginAs(user.email, user.password);
  await fx.postWithCsrf(sid, "/api/v1/auth/active-school", {
    schoolId: adminSchoolId,
  });
  return { sid, userId: user.userId };
}

beforeAll(async () => {
  const admin = await fx.registerAdmin("p12-audit");
  adminSid = admin.sid;
  adminUserId = admin.userId;
  adminSchoolId = admin.schoolId;
  const teacher = await addTeacherMember("audit-teacher");
  teacherSid = teacher.sid;
  teacherUserId = teacher.userId;

  const other = await fx.registerAdmin("p12-audit-other");
  otherSchoolId = other.schoolId;
  otherUserId = other.userId;

  // Fixture audit rows for the admin school plus one in the other school.
  await fx.ownerRun(
    { schoolId: adminSchoolId, userId: adminUserId },
    `INSERT INTO audit_logs (school_id, actor_user_id, actor_role, action, target_type, created_at)
     VALUES ($1, $2, 'school_admin', 'payment.verify', 'payment', '2026-08-01T10:00:00Z'),
            ($1, $2, 'school_admin', 'student.updated', 'student', '2026-08-02T10:00:00Z')`,
    [adminSchoolId, adminUserId],
  );
  await fx.ownerRun(
    { schoolId: adminSchoolId, userId: teacherUserId },
    `INSERT INTO audit_logs (school_id, actor_user_id, actor_role, action, target_type)
     VALUES ($1, $2, 'teacher', 'attendance.taken', 'attendance_session')`,
    [adminSchoolId, teacherUserId],
  );
  await fx.ownerRun(
    { schoolId: otherSchoolId, userId: otherUserId },
    `INSERT INTO audit_logs (school_id, actor_user_id, actor_role, action)
     VALUES ($1, $2, 'school_admin', 'student.created')`,
    [otherSchoolId, otherUserId],
  );
});

describe("P12-04 audit log viewer", () => {
  it("lists the school's audit rows with working filters", async () => {
    const all = await fx.authed(
      request(fx.app.getHttpServer()).get("/api/v1/audit-logs?limit=50"),
      adminSid,
    );
    expect(all.status).toBe(200);
    const actions = data<AuditLogFeed>(all).items.map((item) => item.action);
    expect(actions).toContain("payment.verify");
    expect(actions).toContain("student.updated");
    expect(actions).toContain("attendance.taken");

    const byPrefix = await fx.authed(
      request(fx.app.getHttpServer()).get("/api/v1/audit-logs?action=payment"),
      adminSid,
    );
    expect(byPrefix.status).toBe(200);
    const paymentItems = data<AuditLogFeed>(byPrefix).items;
    expect(paymentItems.length).toBeGreaterThan(0);
    for (const item of paymentItems) {
      expect(item.action.startsWith("payment")).toBe(true);
    }

    const byActor = await fx.authed(
      request(fx.app.getHttpServer()).get(
        `/api/v1/audit-logs?actorUserId=${teacherUserId}&action=attendance.taken`,
      ),
      adminSid,
    );
    expect(byActor.status).toBe(200);
    expect(data<AuditLogFeed>(byActor).items.length).toBe(1);
    expect(data<AuditLogFeed>(byActor).items[0]?.action).toBe(
      "attendance.taken",
    );

    const byTarget = await fx.authed(
      request(fx.app.getHttpServer()).get(
        "/api/v1/audit-logs?targetType=payment",
      ),
      adminSid,
    );
    expect(
      data<AuditLogFeed>(byTarget).items.every(
        (i) => i.targetType === "payment",
      ),
    ).toBe(true);

    const byDate = await fx.authed(
      request(fx.app.getHttpServer()).get(
        "/api/v1/audit-logs?from=2026-08-01T00:00:00Z&to=2026-08-01T23:59:59Z",
      ),
      adminSid,
    );
    expect(byDate.status).toBe(200);
    const dateItems = data<AuditLogFeed>(byDate).items;
    expect(dateItems.some((i) => i.action === "payment.verify")).toBe(true);
    expect(dateItems.some((i) => i.action === "student.updated")).toBe(false);

    const badRange = await fx.authed(
      request(fx.app.getHttpServer()).get(
        "/api/v1/audit-logs?from=2026-08-02T00:00:00Z&to=2026-08-01T00:00:00Z",
      ),
      adminSid,
    );
    expect(badRange.status).toBe(422);
  });

  it("confines a teacher to their own actions (scope test)", async () => {
    const res = await fx.authed(
      request(fx.app.getHttpServer()).get("/api/v1/audit-logs?limit=50"),
      teacherSid,
    );
    expect(res.status).toBe(200);
    const items = data<AuditLogFeed>(res).items;
    expect(items.length).toBeGreaterThan(0);
    for (const item of items) {
      expect(item.actorUserId).toBe(teacherUserId);
    }
    expect(items.some((item) => item.action === "payment.verify")).toBe(false);

    // Trying to widen the scope through a filter cannot escape the own-actor rule.
    const widened = await fx.authed(
      request(fx.app.getHttpServer()).get(
        `/api/v1/audit-logs?actorUserId=${adminUserId}`,
      ),
      teacherSid,
    );
    expect(widened.status).toBe(200);
    const widenedItems = data<AuditLogFeed>(widened).items;
    expect(
      widenedItems.every((item) => item.actorUserId === teacherUserId),
    ).toBe(true);
  });

  it("audits the audit-log access itself", async () => {
    const res = await fx.authed(
      request(fx.app.getHttpServer()).get("/api/v1/audit-logs?limit=5"),
      adminSid,
    );
    expect(res.status).toBe(200);
    const rows = await fx.ownerRun(
      { schoolId: adminSchoolId, userId: adminUserId },
      `SELECT count(*)::int AS count FROM audit_logs
       WHERE action = 'audit_logs.viewed' AND actor_user_id = $1`,
      [adminUserId],
    );
    expect(rows.rows[0].count as number).toBeGreaterThan(0);
  });

  it("paginates with a stable signed cursor and rejects a forged one", async () => {
    const seen: string[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 60; page += 1) {
      const qs =
        cursor === null
          ? "/api/v1/audit-logs?limit=1"
          : `/api/v1/audit-logs?limit=1&cursor=${encodeURIComponent(cursor)}`;
      const res = await fx.authed(
        request(fx.app.getHttpServer()).get(qs),
        adminSid,
      );
      expect(res.status).toBe(200);
      const feed = data<AuditLogFeed>(res);
      for (const item of feed.items) seen.push(item.id);
      cursor = feed.nextCursor;
      if (cursor === null) break;
    }
    expect(cursor).toBeNull();
    expect(new Set(seen).size).toBe(seen.length);

    const forged = await fx.authed(
      request(fx.app.getHttpServer()).get("/api/v1/audit-logs?cursor=bad"),
      adminSid,
    );
    expect(forged.status).toBe(400);
  });

  it("never returns another school's audit rows", async () => {
    const res = await fx.authed(
      request(fx.app.getHttpServer()).get("/api/v1/audit-logs?limit=50"),
      adminSid,
    );
    const items = data<AuditLogFeed>(res).items;
    expect(items.some((item) => item.action === "student.created")).toBe(false);
  });
});
