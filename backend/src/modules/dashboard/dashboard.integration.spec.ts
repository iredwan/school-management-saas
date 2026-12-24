import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type {
  DashboardActivity,
  DashboardSummary,
  SuccessEnvelope,
} from "@sms/contracts";
import { P5Fixture } from "../../test-support/fixture.js";

// P12-03 integration: role-aware dashboard summary (a teacher never receives
// finance numbers) and the dashboard activity cursor feed.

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
let adminSchoolId = "";
let teacherSid = "";
let teacherUserId = "";
let accountantSid = "";

async function addMember(
  label: string,
  role: "teacher" | "accountant",
): Promise<{ sid: string; userId: string }> {
  const user = await fx.registerPlainUser(label);
  await fx.ownerRun(
    { schoolId: adminSchoolId, userId: user.userId },
    `INSERT INTO school_memberships (school_id, user_id, role)
     VALUES ($1, $2, $3)`,
    [adminSchoolId, user.userId, role],
  );
  const sid = await fx.loginAs(user.email, user.password);
  await fx.postWithCsrf(sid, "/api/v1/auth/active-school", {
    schoolId: adminSchoolId,
  });
  return { sid, userId: user.userId };
}

beforeAll(async () => {
  const admin = await fx.registerAdmin("p12-dashboard");
  adminSid = admin.sid;
  adminSchoolId = admin.schoolId;
  const teacher = await addMember("dash-teacher", "teacher");
  teacherSid = teacher.sid;
  teacherUserId = teacher.userId;
  const accountant = await addMember("dash-accountant", "accountant");
  accountantSid = accountant.sid;

  // One audited admin action and one by the teacher (teacher role has no
  // direct writing routes that audit, so we insert a fixture audit row).
  const notice = await fx.postWithCsrf(adminSid, "/api/v1/notices", {
    title: "Dashboard activity fixture",
    body: "Creates a notice.created audit row",
    audienceType: "all",
  });
  expect(notice.status).toBe(201);
  await fx.ownerRun(
    { schoolId: adminSchoolId, userId: teacherUserId },
    `INSERT INTO audit_logs (school_id, actor_user_id, actor_role, action)
     VALUES ($1, $2, 'teacher', 'attendance.taken')`,
    [adminSchoolId, teacherUserId],
  );
});

describe("P12-03 dashboard", () => {
  it("never returns finance numbers to a teacher", async () => {
    const teacher = await fx.authed(
      request(fx.app.getHttpServer()).get("/api/v1/dashboard/summary"),
      teacherSid,
    );
    expect(teacher.status).toBe(200);
    const summary = data<DashboardSummary>(teacher);
    expect(summary.finance).toBeNull();
    expect(summary.attendanceToday).not.toBeNull();
    expect(summary.studentsActive).toBe(0);

    const raw = JSON.stringify(teacher.body);
    expect(raw).not.toContain("outstandingTotal");
    expect(raw).not.toContain("unverifiedPayments");
  });

  it("returns finance cards to accountant and admin, attendance to admin only", async () => {
    const [adminRes, accountantRes] = await Promise.all([
      fx.authed(
        request(fx.app.getHttpServer()).get("/api/v1/dashboard/summary"),
        adminSid,
      ),
      fx.authed(
        request(fx.app.getHttpServer()).get("/api/v1/dashboard/summary"),
        accountantSid,
      ),
    ]);
    expect(adminRes.status).toBe(200);
    expect(accountantRes.status).toBe(200);
    const admin = data<DashboardSummary>(adminRes);
    const accountant = data<DashboardSummary>(accountantRes);
    expect(admin.finance).not.toBeNull();
    expect(typeof admin.finance?.outstandingTotal).toBe("string");
    expect(typeof admin.finance?.unverifiedPayments).toBe("number");
    expect(admin.attendanceToday).not.toBeNull();
    expect(accountant.finance).not.toBeNull();
    expect(accountant.attendanceToday).toBeNull();
    expect(accountant.upcomingExams).toBeNull();
  });

  it("scopes the activity feed to own actions for non-audit roles and paginates by cursor", async () => {
    const adminFeed = await fx.authed(
      request(fx.app.getHttpServer()).get(
        "/api/v1/dashboard/activity?limit=50",
      ),
      adminSid,
    );
    expect(adminFeed.status).toBe(200);
    const adminItems = data<DashboardActivity>(adminFeed).items;
    expect(adminItems.some((item) => item.action === "notice.created")).toBe(
      true,
    );
    expect(adminItems.some((item) => item.action === "attendance.taken")).toBe(
      true,
    );

    const teacherFeed = await fx.authed(
      request(fx.app.getHttpServer()).get(
        "/api/v1/dashboard/activity?limit=50",
      ),
      teacherSid,
    );
    expect(teacherFeed.status).toBe(200);
    const teacherItems = data<DashboardActivity>(teacherFeed).items;
    expect(teacherItems.length).toBeGreaterThan(0);
    for (const item of teacherItems) {
      expect(item.actorUserId).toBe(teacherUserId);
    }
    expect(teacherItems.some((item) => item.action === "notice.created")).toBe(
      false,
    );

    // Cursor pagination: walk the admin feed one item at a time.
    const seen: string[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 40; page += 1) {
      const qs =
        cursor === null
          ? "/api/v1/dashboard/activity?limit=1"
          : `/api/v1/dashboard/activity?limit=1&cursor=${encodeURIComponent(cursor)}`;
      const res = await fx.authed(
        request(fx.app.getHttpServer()).get(qs),
        adminSid,
      );
      expect(res.status).toBe(200);
      const feed = data<DashboardActivity>(res);
      for (const item of feed.items) seen.push(item.id);
      cursor = feed.nextCursor;
      if (cursor === null) break;
    }
    expect(cursor).toBeNull();
    expect(new Set(seen).size).toBe(seen.length);
  });

  it("rejects a forged cursor (400)", async () => {
    const res = await fx.authed(
      request(fx.app.getHttpServer()).get(
        "/api/v1/dashboard/activity?cursor=not-a-real-cursor",
      ),
      adminSid,
    );
    expect(res.status).toBe(400);
  });
});
