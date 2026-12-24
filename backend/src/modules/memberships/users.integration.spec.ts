import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type {
  ErrorEnvelope,
  SuccessEnvelope,
  UserListItem,
  UserList,
} from "@sms/contracts";
import { P5Fixture } from "../../test-support/fixture.js";
import { UsersService } from "./users.service.js";

// P5-03 + P5-05 integration: GET /users (pagination/search/filter/sort) and
// role change / suspend / reactivate / remove with re-auth, last-admin guard,
// session revocation and audit rows.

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

interface MemberFixture {
  readonly email: string;
  readonly userId: string;
  readonly sid: string;
  readonly password: string;
}

async function addMember(
  schoolId: string,
  role: "school_admin" | "teacher" | "accountant",
  label: string,
  status: "active" | "suspended" | "removed" = "active",
): Promise<MemberFixture> {
  const user = await fx.registerPlainUser(label);
  await fx.ownerRun(
    { schoolId, userId: user.userId },
    `INSERT INTO school_memberships (school_id, user_id, role, status)
     VALUES ($1, $2, $3, $4)`,
    [schoolId, user.userId, role, status],
  );
  const sid = await fx.loginAs(user.email, user.password);
  const switched = await fx.postWithCsrf(sid, "/api/v1/auth/active-school", {
    schoolId,
  });
  expect(switched.status).toBe(200);
  return {
    email: user.email,
    userId: user.userId,
    sid,
    password: user.password,
  };
}

describe("P5-03: GET /users", () => {
  it("paginates, searches, filters and sorts with a stable tiebreaker", async () => {
    const admin = await fx.registerAdmin("users-list");
    const zoe = await addMember(admin.schoolId, "teacher", "users-zoe");
    const aaron = await addMember(admin.schoolId, "accountant", "users-aaron");
    await fx.ownerRun(
      { schoolId: admin.schoolId, userId: zoe.userId },
      `UPDATE school_memberships SET status = 'suspended'
       WHERE school_id = $1 AND user_id = $2`,
      [admin.schoolId, zoe.userId],
    );

    const all = await fx.authed(
      request(server()).get("/api/v1/users?pageSize=10"),
      admin.sid,
    );
    expect(all.status).toBe(200);
    const list = (all.body as SuccessEnvelope<UserList>).data;
    expect(list.totalItems).toBe(3);
    expect(list.page).toBe(1);
    expect(list.pageSize).toBe(10);
    expect(list.totalPages).toBe(1);
    expect(list.items.map((item) => item.userId).sort()).toEqual(
      [admin.userId, zoe.userId, aaron.userId].sort(),
    );
    for (const item of list.items) {
      expect(Object.keys(item).sort()).toEqual([
        "email",
        "emailVerified",
        "joinedAt",
        "lastLoginAt",
        "membershipId",
        "name",
        "role",
        "status",
        "userId",
      ]);
    }
    expect(JSON.stringify(list)).not.toContain("password");

    // Search by name (case-insensitive) and by email.
    const byName = await fx.authed(
      request(server()).get("/api/v1/users?search=zoe"),
      admin.sid,
    );
    const named = (byName.body as SuccessEnvelope<UserList>).data;
    expect(named.items).toHaveLength(1);
    expect(named.items[0]?.userId).toBe(zoe.userId);

    const byEmail = await fx.authed(
      request(server()).get(
        `/api/v1/users?search=${encodeURIComponent(aaron.email)}`,
      ),
      admin.sid,
    );
    expect((byEmail.body as SuccessEnvelope<UserList>).data.items).toHaveLength(
      1,
    );

    // Role and status filters.
    const accountants = await fx.authed(
      request(server()).get("/api/v1/users?role=accountant"),
      admin.sid,
    );
    expect(
      (accountants.body as SuccessEnvelope<UserList>).data.items.map(
        (i) => i.userId,
      ),
    ).toEqual([aaron.userId]);

    const suspended = await fx.authed(
      request(server()).get("/api/v1/users?status=suspended"),
      admin.sid,
    );
    expect(
      (suspended.body as SuccessEnvelope<UserList>).data.items.map(
        (i) => i.userId,
      ),
    ).toEqual([zoe.userId]);

    // Sort by join date descending: the newest member comes first.
    const sorted = await fx.authed(
      request(server()).get(
        "/api/v1/users?sortBy=createdAt&sortOrder=desc&pageSize=10",
      ),
      admin.sid,
    );
    const sortedItems = (sorted.body as SuccessEnvelope<UserList>).data.items;
    expect(sortedItems[0]?.userId).toBe(aaron.userId);
    const timestamps = sortedItems.map((i) => i.joinedAt);
    expect(timestamps).toEqual([...timestamps].sort().reverse());

    // Second page with pageSize 10 (only 3 users → empty items, meta intact).
    const page2 = await fx.authed(
      request(server()).get("/api/v1/users?page=2&pageSize=10"),
      admin.sid,
    );
    const page2Body = (page2.body as SuccessEnvelope<UserList>).data;
    expect(page2Body.items).toEqual([]);
    expect(page2Body.totalItems).toBe(3);
    expect(page2Body.page).toBe(2);
  });

  it("rejects invalid queries with 422 and denies users.read to teachers", async () => {
    const admin = await fx.registerAdmin("users-invalid");
    const teacher = await addMember(
      admin.schoolId,
      "teacher",
      "users-inv-teacher",
    );

    const badSize = await fx.authed(
      request(server()).get("/api/v1/users?pageSize=7"),
      admin.sid,
    );
    expect(badSize.status).toBe(422);

    const badSort = await fx.authed(
      request(server()).get("/api/v1/users?sortBy=password"),
      admin.sid,
    );
    expect(badSort.status).toBe(422);

    const unknown = await fx.authed(
      request(server()).get("/api/v1/users?schoolId=abc"),
      admin.sid,
    );
    expect(unknown.status).toBe(422);

    const forbidden = await fx.authed(
      request(server()).get("/api/v1/users"),
      teacher.sid,
    );
    expect(forbidden.status).toBe(403);
    expect((forbidden.body as ErrorEnvelope).error.code).toBe("FORBIDDEN");
  });
});

describe("P5-05: role change, suspend, reactivate, remove", () => {
  it("changes a role with re-authentication, revokes the target's sessions and audits", async () => {
    const admin = await fx.registerAdmin("role-change");
    const target = await addMember(admin.schoolId, "teacher", "role-target");

    const list = await fx.authed(
      request(server()).get(`/api/v1/users?search=role-target`),
      admin.sid,
    );
    const membershipId = (list.body as SuccessEnvelope<UserList>).data.items[0]
      ?.membershipId as string;

    // Wrong password → 422 on currentPassword, nothing changes.
    const wrong = await fx.sendWithCsrf(
      "patch",
      admin.sid,
      `/api/v1/users/${membershipId}/role`,
      { role: "accountant", currentPassword: "definitely-wrong-password" },
    );
    expect(wrong.status).toBe(422);
    expect(
      (wrong.body as ErrorEnvelope).error.fieldErrors?.currentPassword,
    ).toBeDefined();

    const ok = await fx.sendWithCsrf(
      "patch",
      admin.sid,
      `/api/v1/users/${membershipId}/role`,
      { role: "accountant", currentPassword: admin.password },
    );
    expect(ok.status).toBe(200);
    const updated = (ok.body as SuccessEnvelope<UserListItem>).data;
    expect(updated.role).toBe("accountant");
    expect(updated.userId).toBe(target.userId);

    // The target's sessions were revoked (role/permission change, TRD §3.6).
    const me = await fx.authed(
      request(server()).get("/api/v1/auth/me"),
      target.sid,
    );
    expect(me.status).toBe(401);
    const revoked = await fx.ownerRun(
      { platformMode: true },
      `SELECT count(*)::int AS n FROM auth_sessions
       WHERE user_id = $1 AND revoked_reason = 'role_changed'`,
      [target.userId],
    );
    expect(revoked.rows[0].n).toBeGreaterThanOrEqual(1);

    const audit = await fx.ownerRun(
      { platformMode: true },
      `SELECT summary FROM audit_logs
       WHERE action = 'membership.role_changed' AND target_id = $1`,
      [membershipId],
    );
    expect(audit.rows[0]?.summary).toEqual({
      from: "teacher",
      to: "accountant",
    });

    // Self-change is refused with 409.
    const adminRow = await fx.ownerRun(
      { schoolId: admin.schoolId, userId: admin.userId },
      `SELECT id FROM school_memberships
       WHERE school_id = $1 AND user_id = $2`,
      [admin.schoolId, admin.userId],
    );
    const self = await fx.sendWithCsrf(
      "patch",
      admin.sid,
      `/api/v1/users/${adminRow.rows[0].id as string}/role`,
      { role: "teacher", currentPassword: admin.password },
    );
    expect(self.status).toBe(409);
    expect((self.body as ErrorEnvelope).error.code).toBe("CONFLICT");
  });

  it("suspends (revoking sessions), reactivates and removes a membership", async () => {
    const admin = await fx.registerAdmin("membership-life");
    const target = await addMember(admin.schoolId, "teacher", "life-target");
    const list = await fx.authed(
      request(server()).get("/api/v1/users?search=life-target"),
      admin.sid,
    );
    const membershipId = (list.body as SuccessEnvelope<UserList>).data.items[0]
      ?.membershipId as string;

    const suspended = await fx.postWithCsrf(
      admin.sid,
      `/api/v1/users/${membershipId}/suspend`,
      {},
    );
    expect(suspended.status).toBe(200);
    expect((suspended.body as SuccessEnvelope<UserListItem>).data.status).toBe(
      "suspended",
    );
    const me = await fx.authed(
      request(server()).get("/api/v1/auth/me"),
      target.sid,
    );
    expect(me.status).toBe(401);
    const revoked = await fx.ownerRun(
      { platformMode: true },
      `SELECT count(*)::int AS n FROM auth_sessions
       WHERE user_id = $1 AND revoked_reason = 'membership_suspended'`,
      [target.userId],
    );
    expect(revoked.rows[0].n).toBeGreaterThanOrEqual(1);

    const reactivated = await fx.postWithCsrf(
      admin.sid,
      `/api/v1/users/${membershipId}/reactivate`,
      {},
    );
    expect(reactivated.status).toBe(200);
    expect(
      (reactivated.body as SuccessEnvelope<UserListItem>).data.status,
    ).toBe("active");

    const removed = await fx.sendWithCsrf(
      "delete",
      admin.sid,
      `/api/v1/users/${membershipId}`,
    );
    expect(removed.status).toBe(200);
    expect((removed.body as SuccessEnvelope<UserListItem>).data.status).toBe(
      "removed",
    );
    // Never hard-deleted: the row still exists with status removed.
    const row = await fx.ownerRun(
      { platformMode: true },
      `SELECT status FROM school_memberships WHERE id = $1`,
      [membershipId],
    );
    expect(row.rows[0]?.status).toBe("removed");

    const audit = await fx.ownerRun(
      { platformMode: true },
      `SELECT action FROM audit_logs
       WHERE target_id = $1 AND action LIKE 'membership.%'
       ORDER BY created_at`,
      [membershipId],
    );
    expect(audit.rows.map((r) => r.action)).toEqual(
      expect.arrayContaining([
        "membership.suspended",
        "membership.reactivated",
        "membership.removed",
      ]),
    );

    // Unknown / foreign ids return 404.
    const unknown = await fx.postWithCsrf(
      admin.sid,
      `/api/v1/users/${randomUUID()}/suspend`,
      {},
    );
    expect(unknown.status).toBe(404);
    const malformed = await fx.sendWithCsrf(
      "delete",
      admin.sid,
      "/api/v1/users/not-a-uuid",
    );
    expect(malformed.status).toBe(404);

    // Cannot suspend or remove oneself.
    const selfRow = await fx.ownerRun(
      { schoolId: admin.schoolId, userId: admin.userId },
      `SELECT id FROM school_memberships WHERE school_id = $1 AND user_id = $2`,
      [admin.schoolId, admin.userId],
    );
    const selfId = selfRow.rows[0].id as string;
    const selfSuspend = await fx.postWithCsrf(
      admin.sid,
      `/api/v1/users/${selfId}/suspend`,
      {},
    );
    expect(selfSuspend.status).toBe(409);
    const selfRemove = await fx.sendWithCsrf(
      "delete",
      admin.sid,
      `/api/v1/users/${selfId}`,
    );
    expect(selfRemove.status).toBe(409);
  });

  it("protects the last active School Admin (service-level guard)", async () => {
    const admin = await fx.registerAdmin("last-admin");
    const otherSchoolAdmin = await fx.registerAdmin("last-admin-actor");
    const users = fx.app.get(UsersService);
    const membership = await fx.ownerRun(
      { schoolId: admin.schoolId, userId: admin.userId },
      `SELECT id FROM school_memberships WHERE school_id = $1 AND user_id = $2`,
      [admin.schoolId, admin.userId],
    );
    const membershipId = membership.rows[0].id as string;

    await expect(
      users.suspend(
        { schoolId: admin.schoolId },
        admin.schoolId,
        otherSchoolAdmin.userId,
        membershipId,
      ),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    await expect(
      users.changeRole(
        { schoolId: admin.schoolId },
        admin.schoolId,
        otherSchoolAdmin.userId,
        "00000000-0000-7000-8000-000000000000",
        membershipId,
        { role: "teacher", currentPassword: otherSchoolAdmin.password },
      ),
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });
});
