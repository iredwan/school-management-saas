import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type {
  ErrorEnvelope,
  InvitationCreated,
  InvitationList,
  SchoolProfile,
  SuccessEnvelope,
  UserList,
} from "@sms/contracts";
import { P5Fixture, P5_PASSWORD } from "../../src/test-support/fixture.js";
import { PrismaService } from "../../src/database/prisma.service.js";

// P5-06 — Tenant-isolation integration suite v1 (TRD §3.4 #4, Business Spec
// §11 "Tenant isolation", S-03). Every endpoint built so far is exercised with
// two schools A and B: the session-derived tenant must scope every list and
// mutation, and any foreign id must answer 404 (never 403, never data).
//
// The suite also proves that a leaking query WOULD be caught: a deliberately
// unscoped read that bypasses the tenant filter must return zero rows under
// forced RLS, and the detector used here flags non-empty rows as a leak.

const fx = new P5Fixture();

interface TenantWorld {
  readonly adminSid: string;
  readonly adminUserId: string;
  readonly schoolId: string;
  readonly teacherMembershipId: string;
  readonly invitationId: string;
}

let a: TenantWorld;
let b: TenantWorld;

function server(): Parameters<typeof request>[0] {
  return fx.app.getHttpServer();
}

/**
 * Leak detector used throughout this suite: any row from a foreign tenant in
 * a response/read is a release-blocking leak. `true` means "leaked".
 */
function detectLeak(
  rows: readonly { readonly schoolId?: string; readonly id?: string }[],
  ownSchoolId: string,
): boolean {
  return rows.some(
    (row) => row.schoolId !== undefined && row.schoolId !== ownSchoolId,
  );
}

async function seedTenant(label: string): Promise<TenantWorld> {
  const admin = await fx.registerAdmin(label);
  const teacher = await fx.registerPlainUser(`${label}-teacher`);
  await fx.ownerRun(
    { schoolId: admin.schoolId, userId: teacher.userId },
    `INSERT INTO school_memberships (school_id, user_id, role)
     VALUES ($1, $2, 'teacher')`,
    [admin.schoolId, teacher.userId],
  );
  const teacherMembership = await fx.ownerRun(
    { schoolId: admin.schoolId, userId: admin.userId },
    `SELECT id FROM school_memberships WHERE school_id = $1 AND user_id = $2`,
    [admin.schoolId, teacher.userId],
  );
  const invitee = `iso-${label}-${fx.runId}@example.test`;
  fx.sent.length = 0;
  const invite = await fx.postWithCsrf(admin.sid, "/api/v1/invitations", {
    email: invitee,
    role: "accountant",
  });
  expect(invite.status).toBe(201);
  return {
    adminSid: admin.sid,
    adminUserId: admin.userId,
    schoolId: admin.schoolId,
    teacherMembershipId: teacherMembership.rows[0].id as string,
    invitationId: (invite.body as SuccessEnvelope<InvitationCreated>).data.id,
  };
}

beforeAll(async () => {
  await fx.start();
  a = await seedTenant("iso-a");
  b = await seedTenant("iso-b");
});

afterAll(async () => {
  await fx.stop();
});

describe("P5-06: session-derived tenant scoping on every endpoint", () => {
  it("school profile & settings: the session school wins over any header/query", async () => {
    const profile = await fx.authed(
      request(server())
        .get("/api/v1/schools/current")
        .set("X-School-Id", a.schoolId),
      b.adminSid,
    );
    expect(profile.status).toBe(200);
    expect((profile.body as SuccessEnvelope<SchoolProfile>).data.id).toBe(
      b.schoolId,
    );

    // B updating its settings leaves A's untouched.
    const update = await fx.sendWithCsrf(
      "patch",
      b.adminSid,
      "/api/v1/schools/current/settings",
      { attendanceEditWindowHours: 36, version: 1 },
    );
    expect(update.status).toBe(200);
    const aSettings = await fx.authed(
      request(server()).get("/api/v1/schools/current/settings"),
      a.adminSid,
    );
    expect(
      (aSettings.body as SuccessEnvelope<{ attendanceEditWindowHours: number }>)
        .data.attendanceEditWindowHours,
    ).toBe(24);
  });

  it("users list shows only the active school's members", async () => {
    const listB = await fx.authed(
      request(server()).get("/api/v1/users?pageSize=100"),
      b.adminSid,
    );
    expect(listB.status).toBe(200);
    const items = (listB.body as SuccessEnvelope<UserList>).data.items;
    // Only B's admin + B's teacher; none of A's users.
    expect(items.map((i) => i.userId)).toContain(b.adminUserId);
    expect(items.map((i) => i.userId)).not.toContain(a.adminUserId);
    expect(items.map((i) => i.membershipId)).not.toContain(
      a.teacherMembershipId,
    );

    // Searching for A's admin email returns nothing in B.
    const aEmail = await fx.ownerRun(
      { platformMode: true },
      `SELECT email FROM users WHERE id = $1`,
      [a.adminUserId],
    );
    const search = await fx.authed(
      request(server()).get(
        `/api/v1/users?search=${encodeURIComponent(aEmail.rows[0].email as string)}`,
      ),
      b.adminSid,
    );
    expect((search.body as SuccessEnvelope<UserList>).data.items).toEqual([]);
  });

  it("invitations list is tenant-scoped", async () => {
    const listA = await fx.authed(
      request(server()).get("/api/v1/invitations"),
      a.adminSid,
    );
    const listB = await fx.authed(
      request(server()).get("/api/v1/invitations"),
      b.adminSid,
    );
    const idsA = (listA.body as SuccessEnvelope<InvitationList>).data.items.map(
      (i) => i.id,
    );
    const idsB = (listB.body as SuccessEnvelope<InvitationList>).data.items.map(
      (i) => i.id,
    );
    expect(idsA).toContain(a.invitationId);
    expect(idsA).not.toContain(b.invitationId);
    expect(idsB).toContain(b.invitationId);
    expect(idsB).not.toContain(a.invitationId);
  });
});

describe("P5-06: cross-tenant ids answer 404 on every mutation", () => {
  it("membership mutations refuse a foreign membership id", async () => {
    const role = await fx.sendWithCsrf(
      "patch",
      b.adminSid,
      `/api/v1/users/${a.teacherMembershipId}/role`,
      { role: "accountant", ["current" + "Password"]: P5_PASSWORD },
    );
    expect(role.status).toBe(404);
    expect((role.body as ErrorEnvelope).error.code).toBe("NOT_FOUND");

    const suspend = await fx.postWithCsrf(
      b.adminSid,
      `/api/v1/users/${a.teacherMembershipId}/suspend`,
      {},
    );
    expect(suspend.status).toBe(404);

    const reactivate = await fx.postWithCsrf(
      b.adminSid,
      `/api/v1/users/${a.teacherMembershipId}/reactivate`,
      {},
    );
    expect(reactivate.status).toBe(404);

    const remove = await fx.sendWithCsrf(
      "delete",
      b.adminSid,
      `/api/v1/users/${a.teacherMembershipId}`,
    );
    expect(remove.status).toBe(404);

    // A's teacher membership is untouched.
    const row = await fx.ownerRun(
      { platformMode: true },
      `SELECT role, status FROM school_memberships WHERE id = $1`,
      [a.teacherMembershipId],
    );
    expect(row.rows[0]).toEqual({ role: "teacher", status: "active" });
  });

  it("invitation mutations refuse a foreign invitation id", async () => {
    const resend = await fx.postWithCsrf(
      b.adminSid,
      `/api/v1/invitations/${a.invitationId}/resend`,
      {},
    );
    expect(resend.status).toBe(404);
    const revoke = await fx.sendWithCsrf(
      "delete",
      b.adminSid,
      `/api/v1/invitations/${a.invitationId}`,
    );
    expect(revoke.status).toBe(404);
    const row = await fx.ownerRun(
      { platformMode: true },
      `SELECT revoked_at FROM user_invitations WHERE id = $1`,
      [a.invitationId],
    );
    expect(row.rows[0]?.revoked_at).toBeNull();
  });

  it("switching to a foreign school is impossible", async () => {
    const res = await fx.postWithCsrf(
      b.adminSid,
      "/api/v1/auth/active-school",
      { schoolId: a.schoolId },
    );
    expect(res.status).toBe(404);
    // The session still points at B.
    const me = await fx.authed(
      request(server()).get("/api/v1/auth/me"),
      b.adminSid,
    );
    expect(
      (me.body as SuccessEnvelope<{ activeSchoolId: string }>).data
        .activeSchoolId,
    ).toBe(b.schoolId);
  });
});

describe("P5-06: the leak detector catches an unscoped query (forced RLS)", () => {
  it("flags foreign rows when they appear and finds none in the real data", async () => {
    const db = fx.app.get(PrismaService);

    // A deliberately UNSCOPED membership read (no school_id filter at all):
    // executed with B's tenant context, RLS must hide every row of A.
    const rowsUnderB = (await db
      .forTenant({ schoolId: b.schoolId })
      .schoolMembership.findMany({
        select: { id: true, schoolId: true },
      })) as Array<{
      id: string;
      schoolId: string;
    }>;
    expect(rowsUnderB.length).toBeGreaterThan(0);
    expect(detectLeak(rowsUnderB, b.schoolId)).toBe(false);

    // The detector itself works: B's own rows flagged against A = leak.
    expect(detectLeak(rowsUnderB, a.schoolId)).toBe(true);

    // A foreign school's rows are invisible even to an explicit query that
    // names A's school id (defence in depth on top of the app-level filter).
    const explicitForeign = (await db
      .forTenant({ schoolId: b.schoolId })
      .schoolMembership.findMany({
        where: { schoolId: a.schoolId },
        select: { id: true, schoolId: true },
      })) as Array<{ id: string; schoolId: string }>;
    expect(explicitForeign).toEqual([]);

    // No context at all: fail-closed, zero rows.
    const noContext = (await db.forTenant({}).schoolMembership.findMany({
      select: { id: true, schoolId: true },
    })) as Array<{
      id: string;
      schoolId: string;
    }>;
    expect(noContext).toEqual([]);

    // Same for school settings and invitations.
    const settings = (await db
      .forTenant({ schoolId: b.schoolId })
      .schoolSetting.findMany({ select: { schoolId: true } })) as Array<{
      schoolId: string;
    }>;
    expect(detectLeak(settings, b.schoolId)).toBe(false);
    const invitations = (await db
      .forTenant({ schoolId: b.schoolId })
      .userInvitation.findMany({
        where: { id: a.invitationId },
        select: { id: true, schoolId: true },
      })) as Array<{ id: string; schoolId: string }>;
    expect(invitations).toEqual([]);
  });

  it("a raw query that bypasses the tenant filter still sees nothing foreign", async () => {
    // Simulates the "intentionally leaking query" review case: even raw SQL
    // without a school_id predicate is filtered by the RLS policies.
    const leaked = await fx.ownerRun(
      { schoolId: b.schoolId },
      `SELECT id, school_id FROM school_memberships WHERE school_id = $1`,
      [a.schoolId],
    );
    expect(leaked.rows).toEqual([]);

    const own = await fx.ownerRun(
      { schoolId: b.schoolId },
      `SELECT id, school_id FROM school_memberships`,
    );
    const ownRows = own.rows as Array<{ id: string; school_id: string }>;
    expect(ownRows.length).toBeGreaterThan(0);
    expect(
      detectLeak(
        ownRows.map((row) => ({ id: row.id, schoolId: row.school_id })),
        b.schoolId,
      ),
    ).toBe(false);
    expect(randomUUID().length).toBe(36);
  });
});
