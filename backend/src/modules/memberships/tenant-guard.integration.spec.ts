import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AuthMe, ErrorEnvelope, SuccessEnvelope } from "@sms/contracts";
import { P5Fixture } from "../../test-support/fixture.js";

// P5-02 integration: TenantGuard (active school from the session, no caching),
// suspended-school denial with session revocation, and POST /auth/active-school.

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

describe("P5-02: POST /auth/active-school", () => {
  it("switches the active school for a member of two schools", async () => {
    const admin = await fx.registerAdmin("guard-switch");
    const secondSchoolId = randomUUID();
    await fx.ownerRun(
      { userId: admin.userId },
      `INSERT INTO schools (id, name, slug, created_by, status)
       VALUES ($1, $2, $3, $4, 'active')`,
      [
        secondSchoolId,
        "P5 Second School",
        `p5-second-${fx.runId}`,
        admin.userId,
      ],
    );
    await fx.ownerRun(
      { schoolId: secondSchoolId, userId: admin.userId },
      `INSERT INTO school_memberships (school_id, user_id, role)
       VALUES ($1, $2, 'teacher')`,
      [secondSchoolId, admin.userId],
    );

    const res = await fx.postWithCsrf(admin.sid, "/api/v1/auth/active-school", {
      schoolId: secondSchoolId,
    });
    expect(res.status).toBe(200);
    const me = (res.body as SuccessEnvelope<AuthMe>).data;
    expect(me.activeSchoolId).toBe(secondSchoolId);
    expect(me.permissions).toEqual(
      expect.arrayContaining(["attendance.read", "marks.enter"]),
    );
    expect(me.permissions).not.toContain("users.manage");

    // The next request runs in the new tenant context: the profile is the
    // second school and the teacher permissions apply (403 on settings).
    const profile = await fx.authed(
      request(server()).get("/api/v1/schools/current"),
      admin.sid,
    );
    expect(profile.status).toBe(200);
    expect((profile.body as SuccessEnvelope<{ id: string }>).data.id).toBe(
      secondSchoolId,
    );
    const settings = await fx.authed(
      request(server()).get("/api/v1/schools/current/settings"),
      admin.sid,
    );
    expect(settings.status).toBe(403);

    const audit = await fx.ownerRun(
      { platformMode: true },
      `SELECT count(*)::int AS n FROM audit_logs
       WHERE action = 'auth.active_school_changed' AND actor_user_id = $1
         AND school_id = $2`,
      [admin.userId, secondSchoolId],
    );
    expect(audit.rows[0].n).toBe(1);
  });

  it("returns 404 for a school the user does not belong to and 422 for a bad body", async () => {
    const admin = await fx.registerAdmin("guard-foreign");
    const other = await fx.registerAdmin("guard-other");

    const foreign = await fx.postWithCsrf(
      admin.sid,
      "/api/v1/auth/active-school",
      { schoolId: other.schoolId },
    );
    expect(foreign.status).toBe(404);
    expect((foreign.body as ErrorEnvelope).error.code).toBe("NOT_FOUND");

    const malformed = await fx.postWithCsrf(
      admin.sid,
      "/api/v1/auth/active-school",
      { schoolId: "not-a-uuid" },
    );
    expect(malformed.status).toBe(422);

    const injected = await fx.postWithCsrf(
      admin.sid,
      "/api/v1/auth/active-school",
      { schoolId: admin.schoolId, role: "school_admin" },
    );
    expect(injected.status).toBe(422);
  });

  it("refuses a suspended school and revokes the user's sessions", async () => {
    const admin = await fx.registerAdmin("guard-suspend-school");
    await fx.ownerRun(
      { platformMode: true },
      `UPDATE schools SET status = 'suspended',
              suspended_at = now(), suspended_reason = 'Policy review'
       WHERE id = $1`,
      [admin.schoolId],
    );

    const denied = await fx.authed(
      request(server()).get("/api/v1/schools/current"),
      admin.sid,
    );
    expect(denied.status).toBe(403);
    expect((denied.body as ErrorEnvelope).error.code).toBe("FORBIDDEN");

    // S-19: the session is revoked immediately.
    const me = await fx.authed(
      request(server()).get("/api/v1/auth/me"),
      admin.sid,
    );
    expect(me.status).toBe(401);
    const sessions = await fx.ownerRun(
      { platformMode: true },
      `SELECT count(*)::int AS n FROM auth_sessions
       WHERE user_id = $1 AND revoked_reason = 'school_suspended'`,
      [admin.userId],
    );
    expect(sessions.rows[0].n).toBeGreaterThanOrEqual(1);

    // Switching to the suspended school is refused as well.
    const freshSid = await fx.loginAs(admin.email, admin.password);
    const switchRes = await fx.postWithCsrf(
      freshSid,
      "/api/v1/auth/active-school",
      { schoolId: admin.schoolId },
    );
    expect(switchRes.status).toBe(403);
    expect(freshSid).toBeDefined();
  });

  it("refuses a suspended membership (no cached role)", async () => {
    const admin = await fx.registerAdmin("guard-member");
    const ok = await fx.authed(
      request(server()).get("/api/v1/schools/current"),
      admin.sid,
    );
    expect(ok.status).toBe(200);

    // Suspend the membership: the very next request is denied (read per
    // request, no in-memory cache).
    await fx.ownerRun(
      { schoolId: admin.schoolId, userId: admin.userId },
      `UPDATE school_memberships SET status = 'suspended'
       WHERE school_id = $1 AND user_id = $2`,
      [admin.schoolId, admin.userId],
    );
    const denied = await fx.authed(
      request(server()).get("/api/v1/schools/current"),
      admin.sid,
    );
    expect(denied.status).toBe(403);
    expect((denied.body as ErrorEnvelope).error.code).toBe("FORBIDDEN");

    // Removing the membership is denied too (and never resurfaces).
    await fx.ownerRun(
      { schoolId: admin.schoolId, userId: admin.userId },
      `UPDATE school_memberships SET status = 'removed'
       WHERE school_id = $1 AND user_id = $2`,
      [admin.schoolId, admin.userId],
    );
    const gone = await fx.authed(
      request(server()).get("/api/v1/schools/current"),
      admin.sid,
    );
    expect(gone.status).toBe(403);
  });

  it("denies tenant routes when no school is active", async () => {
    const admin = await fx.registerAdmin("guard-noschool");
    await fx.postWithCsrf(admin.sid, "/api/v1/auth/logout", {});
    const sid = await fx.loginAs(admin.email, admin.password);
    // Log in against a session with no active school by clearing it.
    await fx.ownerRun(
      { platformMode: true },
      `UPDATE auth_sessions SET active_school_id = NULL WHERE user_id = $1`,
      [admin.userId],
    );

    const denied = await fx.authed(
      request(server()).get("/api/v1/schools/current"),
      sid,
    );
    expect(denied.status).toBe(403);
    expect((denied.body as ErrorEnvelope).error.message).toBe(
      "Select a school to continue.",
    );

    // Session-only routes keep working (own profile, session list).
    const me = await fx.authed(request(server()).get("/api/v1/auth/me"), sid);
    expect(me.status).toBe(200);
  });
});
