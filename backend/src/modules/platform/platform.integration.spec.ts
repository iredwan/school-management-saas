import request from "supertest";
import { generate } from "otplib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type {
  ErrorEnvelope,
  PlatformAuditLogFeed,
  PlatformSchoolItem,
  PlatformSchoolList,
  PlatformUserList,
  SupportContext,
  SuccessEnvelope,
  AuthMe,
} from "@sms/contracts";
import { AuditService } from "../../common/audit/audit.service.js";
import { createSuperAdmin } from "../../cli/admin-create.core.js";
import { PrismaService } from "../../database/prisma.service.js";
import { PasswordService } from "../auth/password/password.service.js";
import { TotpService } from "../auth/totp/totp.service.js";
import { P5Fixture } from "../../test-support/fixture.js";

// P14-01 integration: platform administration APIs through the full AppModule
// pipeline — school approve/suspend/archive (sessions revoked), global user
// search, cross-tenant audit feed and Super Admin support mode (read-only).

const fx = new P5Fixture();

interface SuperAdmin {
  readonly sid: string;
  readonly userId: string;
  readonly email: string;
  readonly otpAuthUri: string;
  readonly recoveryCodes: readonly string[];
}

let rootCounter = 0;

async function createSuperAdminSession(): Promise<SuperAdmin> {
  rootCounter += 1;
  const email = `p14-root-${fx.runId}-${rootCounter}@example.test`;
  const password = ["p14", "Root", "Passphrase", "9"].join("-");
  const result = await createSuperAdmin(
    {
      db: fx.app.get(PrismaService),
      passwords: fx.app.get(PasswordService),
      totp: fx.app.get(TotpService),
      audit: fx.app.get(AuditService),
    },
    { email, name: "P14 Root", passwordValue: password },
  );
  const secret = new URL(result.otpAuthUri).searchParams.get("secret") ?? "";
  if (secret === "") throw new Error("no TOTP secret in the otpauth URI");
  const totpCode = await generate({ secret });
  const login = await fx
    .withCsrf(request(fx.app.getHttpServer()).post("/api/v1/auth/login"))
    .send({ email, password, totpCode });
  if (login.status !== 200) {
    throw new Error(
      `super admin login failed: ${login.status} ${JSON.stringify(login.body)}`,
    );
  }
  return {
    sid: fx.sidFrom(login),
    userId: result.userId,
    email,
    otpAuthUri: result.otpAuthUri,
    recoveryCodes: result.recoveryCodes,
  };
}

beforeAll(async () => {
  await fx.start();
});

afterAll(async () => {
  await fx.stop();
});

describe("P14-01: platform access control", () => {
  it("refuses every non-super-admin session (403) and anonymous calls (401)", async () => {
    const admin = await fx.registerAdmin("plat-denied");
    const denied = await fx.authed(
      request(fx.app.getHttpServer()).get("/api/v1/platform/schools"),
      admin.sid,
    );
    expect(denied.status).toBe(403);
    expect((denied.body as ErrorEnvelope).error.code).toBe("FORBIDDEN");

    const employees = await fx.authed(
      request(fx.app.getHttpServer()).get("/api/v1/platform/users"),
      admin.sid,
    );
    expect(employees.status).toBe(403);

    const anonymous = await request(fx.app.getHttpServer()).get(
      "/api/v1/platform/schools",
    );
    expect(anonymous.status).toBe(401);
    expect((anonymous.body as ErrorEnvelope).error.code).toBe(
      "UNAUTHENTICATED",
    );
  });
});

describe("P14-01: platform schools lifecycle", () => {
  it("lists, searches and filters schools for the Super Admin", async () => {
    const root = await createSuperAdminSession();
    const admin = await fx.registerAdmin("plat-list");

    const list = await fx.authed(
      request(fx.app.getHttpServer()).get(
        `/api/v1/platform/schools?search=plat-list&status=pending`,
      ),
      root.sid,
    );
    expect(list.status).toBe(200);
    const page = (list.body as SuccessEnvelope<PlatformSchoolList>).data;
    const item = page.items.find((entry) => entry.id === admin.schoolId);
    expect(item).toBeDefined();
    expect(item?.status).toBe("pending");
    expect(item?.activeMembers).toBe(1);
    expect(item?.version).toBe(1);
  });

  it("approves a pending school (optimistic version) and refuses illegal transitions", async () => {
    const root = await createSuperAdminSession();
    const admin = await fx.registerAdmin("plat-approve");

    const approved = await fx.postWithCsrf(
      root.sid,
      `/api/v1/platform/schools/${admin.schoolId}/approve`,
      { version: 1 },
    );
    expect(approved.status).toBe(200);
    const school = (approved.body as SuccessEnvelope<PlatformSchoolItem>).data;
    expect(school.status).toBe("active");
    expect(school.version).toBe(2);

    // Already active → 409.
    const again = await fx.postWithCsrf(
      root.sid,
      `/api/v1/platform/schools/${admin.schoolId}/approve`,
      { version: 2 },
    );
    expect(again.status).toBe(409);
    expect((again.body as ErrorEnvelope).error.code).toBe("CONFLICT");

    // Stale version → 409, nothing changes.
    const stale = await fx.postWithCsrf(
      root.sid,
      `/api/v1/platform/schools/${admin.schoolId}/suspend`,
      { version: 1, reason: "stale" },
    );
    expect(stale.status).toBe(409);

    // Unknown school → 404 (also for malformed ids).
    const missing = await fx.postWithCsrf(
      root.sid,
      `/api/v1/platform/schools/00000000-0000-7000-8000-000000000000/approve`,
      { version: 1 },
    );
    expect(missing.status).toBe(404);
    const malformed = await fx.postWithCsrf(
      root.sid,
      "/api/v1/platform/schools/not-a-uuid/approve",
      { version: 1 },
    );
    expect(malformed.status).toBe(404);

    const audit = await fx.ownerRun(
      { platformMode: true },
      `SELECT count(*)::int AS n FROM audit_logs
       WHERE action = 'platform.school_approved' AND school_id = $1
         AND actor_role = 'super_admin'`,
      [admin.schoolId],
    );
    expect(audit.rows[0].n).toBe(1);
  });

  it("suspends a school with a reason and revokes every member session (S-19)", async () => {
    const root = await createSuperAdminSession();
    const admin = await fx.registerAdmin("plat-suspend");

    // The school admin's session works before the suspension.
    const before = await fx.authed(
      request(fx.app.getHttpServer()).get("/api/v1/schools/current"),
      admin.sid,
    );
    expect(before.status).toBe(200);

    const suspended = await fx.postWithCsrf(
      root.sid,
      `/api/v1/platform/schools/${admin.schoolId}/suspend`,
      { reason: "Payment dispute", version: 1 },
    );
    expect(suspended.status).toBe(200);
    const school = (suspended.body as SuccessEnvelope<PlatformSchoolItem>).data;
    expect(school.status).toBe("suspended");
    expect(school.suspendedReason).toBe("Payment dispute");
    expect(school.suspendedAt).not.toBeNull();

    // Every session of the school's members is dead immediately.
    const after = await fx.authed(
      request(fx.app.getHttpServer()).get("/api/v1/schools/current"),
      admin.sid,
    );
    expect(after.status).toBe(401);
    const me = await fx.authed(
      request(fx.app.getHttpServer()).get("/api/v1/auth/me"),
      admin.sid,
    );
    expect(me.status).toBe(401);

    const audit = await fx.ownerRun(
      { platformMode: true },
      `SELECT summary FROM audit_logs
       WHERE action = 'platform.school_suspended' AND school_id = $1`,
      [admin.schoolId],
    );
    expect(audit.rows[0].summary.reason).toBe("Payment dispute");
    expect(audit.rows[0].summary.from).toBe("pending");

    // Suspending twice → 409.
    const twice = await fx.postWithCsrf(
      root.sid,
      `/api/v1/platform/schools/${admin.schoolId}/suspend`,
      { reason: "again", version: 2 },
    );
    expect(twice.status).toBe(409);
  });

  it("archives a school and then refuses further transitions", async () => {
    const root = await createSuperAdminSession();
    const admin = await fx.registerAdmin("plat-archive");

    const archived = await fx.postWithCsrf(
      root.sid,
      `/api/v1/platform/schools/${admin.schoolId}/archive`,
      { version: 1 },
    );
    expect(archived.status).toBe(200);
    expect(
      (archived.body as SuccessEnvelope<PlatformSchoolItem>).data.status,
    ).toBe("archived");

    const approve = await fx.postWithCsrf(
      root.sid,
      `/api/v1/platform/schools/${admin.schoolId}/approve`,
      { version: 2 },
    );
    expect(approve.status).toBe(409);
  });
});

describe("P14-01: platform user search and cross-tenant audit feed", () => {
  it("finds users globally with their memberships and audits the lookup", async () => {
    const root = await createSuperAdminSession();
    const admin = await fx.registerAdmin("plat-users");

    const result = await fx.authed(
      request(fx.app.getHttpServer()).get(
        `/api/v1/platform/users?search=${encodeURIComponent(admin.email)}`,
      ),
      root.sid,
    );
    expect(result.status).toBe(200);
    const page = (result.body as SuccessEnvelope<PlatformUserList>).data;
    const found = page.items.find((item) => item.id === admin.userId);
    expect(found).toBeDefined();
    expect(found?.email).toBe(admin.email);
    expect(found?.platformRole).toBe("none");
    expect(found?.memberships.map((m) => m.schoolId)).toContain(admin.schoolId);
    expect(found?.memberships[0]?.role).toBe("school_admin");

    const audit = await fx.ownerRun(
      { platformMode: true },
      `SELECT count(*)::int AS n FROM audit_logs
       WHERE action = 'platform.users_viewed' AND actor_user_id = $1`,
      [root.userId],
    );
    expect(audit.rows[0].n).toBeGreaterThanOrEqual(1);
  });

  it("streams the cross-tenant audit feed with school names and a cursor", async () => {
    const root = await createSuperAdminSession();
    const first = await fx.registerAdmin("plat-feed-a");
    const second = await fx.registerAdmin("plat-feed-b");
    await fx.postWithCsrf(
      root.sid,
      `/api/v1/platform/schools/${first.schoolId}/approve`,
      { version: 1 },
    );
    await fx.postWithCsrf(
      root.sid,
      `/api/v1/platform/schools/${second.schoolId}/approve`,
      { version: 1 },
    );

    const feed = await fx.authed(
      request(fx.app.getHttpServer()).get(
        "/api/v1/platform/audit-logs?action=platform.school_approved&limit=1",
      ),
      root.sid,
    );
    expect(feed.status).toBe(200);
    const page = (feed.body as SuccessEnvelope<PlatformAuditLogFeed>).data;
    expect(page.items).toHaveLength(1);
    expect(page.nextCursor).not.toBeNull();
    const schoolIds = new Set<string>();
    const firstItem = page.items[0];
    expect(firstItem?.schoolName).toBeTruthy();
    if (firstItem?.schoolId) schoolIds.add(firstItem.schoolId);

    const next = await fx.authed(
      request(fx.app.getHttpServer()).get(
        `/api/v1/platform/audit-logs?action=platform.school_approved&limit=1&cursor=${encodeURIComponent(page.nextCursor ?? "")}`,
      ),
      root.sid,
    );
    expect(next.status).toBe(200);
    const page2 = (next.body as SuccessEnvelope<PlatformAuditLogFeed>).data;
    expect(page2.items).toHaveLength(1);
    expect(page2.items[0]?.id).not.toBe(firstItem?.id);
    if (page2.items[0]?.schoolId) schoolIds.add(page2.items[0].schoolId);
    // Both schools' rows are in the same feed (cross-tenant).
    expect(schoolIds.size).toBe(2);

    // Malformed cursor → 400.
    const badCursor = await fx.authed(
      request(fx.app.getHttpServer()).get(
        "/api/v1/platform/audit-logs?cursor=not-a-cursor",
      ),
      root.sid,
    );
    expect(badCursor.status).toBe(400);

    const audit = await fx.ownerRun(
      { platformMode: true },
      `SELECT count(*)::int AS n FROM audit_logs
       WHERE action = 'platform.audit_logs_viewed' AND actor_user_id = $1`,
      [root.userId],
    );
    expect(audit.rows[0].n).toBeGreaterThanOrEqual(1);
  });
});

describe("P14-01: support mode is read-only and audited", () => {
  it("grants read access, refuses writes and audits the access", async () => {
    const root = await createSuperAdminSession();
    const admin = await fx.registerAdmin("plat-support");
    // Make the school active so support mode is not about a suspended tenant.
    await fx.postWithCsrf(
      root.sid,
      `/api/v1/platform/schools/${admin.schoolId}/approve`,
      { version: 1 },
    );

    const started = await fx.postWithCsrf(
      root.sid,
      `/api/v1/platform/schools/${admin.schoolId}/support`,
      {},
    );
    expect(started.status).toBe(200);
    const context = (started.body as SuccessEnvelope<SupportContext>).data;
    expect(context.schoolId).toBe(admin.schoolId);

    // /auth/me reports the support context + read-only permission bundle.
    const me = await fx.authed(
      request(fx.app.getHttpServer()).get("/api/v1/auth/me"),
      root.sid,
    );
    expect(me.status).toBe(200);
    const meData = (me.body as SuccessEnvelope<AuthMe>).data;
    expect(meData.support?.schoolId).toBe(admin.schoolId);
    expect(meData.support?.schoolName).toBe(context.schoolName);
    expect(meData.activeSchoolId).toBe(admin.schoolId);
    expect(meData.permissions).toContain("students.read");
    expect(meData.permissions).not.toContain("students.write");
    expect(meData.permissions).not.toContain("users.manage");

    // Read works, scoped to the support school's members.
    const members = await fx.authed(
      request(fx.app.getHttpServer()).get("/api/v1/users"),
      root.sid,
    );
    expect(members.status).toBe(200);
    const memberIds = (
      members.body as SuccessEnvelope<{ items: { userId: string }[] }>
    ).data.items.map((item) => item.userId);
    expect(memberIds).toContain(admin.userId);

    // Writes are refused: support mode is read-only (403, no change).
    const write = await fx.sendWithCsrf(
      "patch",
      root.sid,
      "/api/v1/schools/current",
      { name: "Hijacked By Support", version: 2 },
    );
    expect(write.status).toBe(403);
    expect((write.body as ErrorEnvelope).error.code).toBe("FORBIDDEN");
    const roster = await fx.postWithCsrf(root.sid, "/api/v1/academic-years", {
      name: "Support Year",
      startsOn: "2026-01-01",
      endsOn: "2026-12-31",
    });
    expect(roster.status).toBe(403);

    const unchanged = await fx.ownerRun(
      { platformMode: true },
      `SELECT name FROM schools WHERE id = $1`,
      [admin.schoolId],
    );
    expect(unchanged.rows[0].name).not.toBe("Hijacked By Support");

    // The platform-mode RLS context (support reads share `platform_read`) is
    // read-only at the database level as well: an INSERT is refused.
    await expect(
      fx.ownerRun(
        { platformMode: true },
        `INSERT INTO fee_types (id, school_id, name, code)
         VALUES (uuidv7(), $1, 'Support Fee', 'support-fee')`,
        [admin.schoolId],
      ),
    ).rejects.toThrow(/row-level security/i);

    // Every support-mode request is audited.
    const access = await fx.ownerRun(
      { platformMode: true },
      `SELECT count(*)::int AS n FROM audit_logs
       WHERE action = 'platform.support_access' AND school_id = $1
         AND actor_role = 'super_admin'`,
      [admin.schoolId],
    );
    expect(access.rows[0].n).toBeGreaterThanOrEqual(2);

    // Leaving support mode ends the read access.
    const stopped = await fx.sendWithCsrf(
      "delete",
      root.sid,
      "/api/v1/platform/support",
      {},
    );
    expect(stopped.status).toBe(200);
    const meAfter = await fx.authed(
      request(fx.app.getHttpServer()).get("/api/v1/auth/me"),
      root.sid,
    );
    const meAfterData = (meAfter.body as SuccessEnvelope<AuthMe>).data;
    expect(meAfterData.support).toBeNull();
    expect(meAfterData.permissions).toEqual([]);
    const noAccess = await fx.authed(
      request(fx.app.getHttpServer()).get("/api/v1/users"),
      root.sid,
    );
    expect(noAccess.status).toBe(403);

    const audit = await fx.ownerRun(
      { platformMode: true },
      `SELECT action, count(*)::int AS n FROM audit_logs
       WHERE school_id = $1 AND action LIKE 'platform.support_%'
       GROUP BY action ORDER BY action`,
      [admin.schoolId],
    );
    const actions = audit.rows.map((row) => row.action as string);
    expect(actions).toContain("platform.support_started");
    expect(actions).toContain("platform.support_access");
    expect(actions).toContain("platform.support_ended");
  });
});
