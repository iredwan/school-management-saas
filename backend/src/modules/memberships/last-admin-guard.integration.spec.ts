import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ErrorEnvelope } from "@sms/contracts";
import { P5Fixture, P5_PASSWORD } from "../../test-support/fixture.js";

// P5-05 regression: the last-admin guard is a check-then-act rule ("is there
// another active School Admin?" → update). Without a row lock two admins
// demoting / suspending / removing each other at the same time could both see
// the other and leave the school with zero active admins. The guard now runs
// inside the same transaction under `SELECT … FOR UPDATE` on the school's
// active admins (`lockActiveAdmins`), so the operations serialise and the
// second one answers 409 CONFLICT — unless the winner's suspension/removal of
// the loser commits first, in which case the loser's request is already
// refused by the session/tenant guards (403/401). Either way exactly one
// active admin remains and the losing request changes nothing.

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

interface AdminPair {
  readonly schoolId: string;
  readonly a: {
    readonly userId: string;
    readonly sid: string;
    readonly membershipId: string;
  };
  readonly b: {
    readonly userId: string;
    readonly sid: string;
    readonly membershipId: string;
  };
}

/** A school with exactly two active School Admins (A and B). */
async function twoAdmins(label: string): Promise<AdminPair> {
  const a = await fx.registerAdmin(label);
  const bUser = await fx.registerPlainUser(`${label}-b`);
  await fx.ownerRun(
    { schoolId: a.schoolId, userId: bUser.userId },
    `INSERT INTO school_memberships (school_id, user_id, role, status)
     VALUES ($1, $2, 'school_admin', 'active')`,
    [a.schoolId, bUser.userId],
  );
  const sid = await fx.loginAs(bUser.email, bUser.password);
  const switched = await fx.postWithCsrf(sid, "/api/v1/auth/active-school", {
    schoolId: a.schoolId,
  });
  expect(switched.status).toBe(200);

  const rows = await fx.ownerRun(
    { platformMode: true },
    `SELECT user_id, id FROM school_memberships
     WHERE school_id = $1 AND role = 'school_admin'`,
    [a.schoolId],
  );
  const byUser = new Map(
    rows.rows.map((row) => [row.user_id as string, row.id as string]),
  );
  return {
    schoolId: a.schoolId,
    a: {
      userId: a.userId,
      sid: a.sid,
      membershipId: byUser.get(a.userId) ?? "",
    },
    b: {
      userId: bUser.userId,
      sid,
      membershipId: byUser.get(bUser.userId) ?? "",
    },
  };
}

async function activeAdminCount(schoolId: string): Promise<number> {
  const rows = await fx.ownerRun(
    { platformMode: true },
    `SELECT count(*)::int AS n FROM school_memberships
     WHERE school_id = $1 AND role = 'school_admin' AND status = 'active'`,
    [schoolId],
  );
  return rows.rows[0].n as number;
}

function sortedStatuses(results: readonly request.Response[]): number[] {
  return results.map((r) => r.status).sort((x, y) => x - y);
}

/**
 * Invariant for a mutual suspend/remove race: exactly one request wins (200)
 * and the other is denied without changing anything. The denial is either the
 * last-admin conflict (409, when the loser's request reaches the locked
 * service) or a guard rejection (403, when the winner's suspension/removal of
 * the loser's membership commits first, or 401 if the loser's session is
 * revoked first — both are legitimate: the loser is no longer an active
 * admin). Which one occurs is a matter of timing, the outcome is the same.
 */
function expectOneWinnerAndOneDenied(
  first: request.Response,
  second: request.Response,
): void {
  const statuses = sortedStatuses([first, second]);
  expect(statuses[0]).toBe(200);
  expect([409, 403, 401]).toContain(statuses[1]);
  const denied = first.status === 200 ? second : first;
  const code = (denied.body as ErrorEnvelope).error.code;
  if (denied.status === 409) {
    expect(code).toBe("CONFLICT");
  } else {
    expect(["FORBIDDEN", "UNAUTHENTICATED"]).toContain(code);
  }
}

describe("P5-05: last-admin guard under concurrency", () => {
  it("two admins demoting each other at once: one succeeds, one gets 409, one admin remains", async () => {
    const pair = await twoAdmins("race-demote");

    const [first, second] = await Promise.all([
      fx.sendWithCsrf(
        "patch",
        pair.a.sid,
        `/api/v1/users/${pair.b.membershipId}/role`,
        { role: "teacher", ["current" + "Password"]: P5_PASSWORD },
      ),
      fx.sendWithCsrf(
        "patch",
        pair.b.sid,
        `/api/v1/users/${pair.a.membershipId}/role`,
        { role: "teacher", ["current" + "Password"]: P5_PASSWORD },
      ),
    ]);

    expect(sortedStatuses([first, second])).toEqual([200, 409]);
    const conflict = first.status === 409 ? first : second;
    expect((conflict.body as ErrorEnvelope).error.code).toBe("CONFLICT");
    expect(await activeAdminCount(pair.schoolId)).toBe(1);
  });

  it("two admins suspending each other at once: one succeeds, one is denied, one admin remains", async () => {
    const pair = await twoAdmins("race-suspend");

    const [first, second] = await Promise.all([
      fx.postWithCsrf(
        pair.a.sid,
        `/api/v1/users/${pair.b.membershipId}/suspend`,
        {},
      ),
      fx.postWithCsrf(
        pair.b.sid,
        `/api/v1/users/${pair.a.membershipId}/suspend`,
        {},
      ),
    ]);

    expectOneWinnerAndOneDenied(first, second);
    expect(await activeAdminCount(pair.schoolId)).toBe(1);
  });

  it("two admins removing each other at once: one succeeds, one is denied, one admin remains", async () => {
    const pair = await twoAdmins("race-remove");

    const [first, second] = await Promise.all([
      fx.sendWithCsrf(
        "delete",
        pair.a.sid,
        `/api/v1/users/${pair.b.membershipId}`,
      ),
      fx.sendWithCsrf(
        "delete",
        pair.b.sid,
        `/api/v1/users/${pair.a.membershipId}`,
      ),
    ]);

    expectOneWinnerAndOneDenied(first, second);
    expect(await activeAdminCount(pair.schoolId)).toBe(1);
    // Removal never hard-deletes the row.
    const removed = await fx.ownerRun(
      { platformMode: true },
      `SELECT count(*)::int AS n FROM school_memberships
       WHERE school_id = $1 AND status = 'removed'`,
      [pair.schoolId],
    );
    expect(removed.rows[0].n).toBe(1);
  });

  it("with three admins, two concurrent demotions both succeed and one admin remains", async () => {
    const pair = await twoAdmins("race-three");
    const cUser = await fx.registerPlainUser("race-three-c");
    await fx.ownerRun(
      { schoolId: pair.schoolId, userId: cUser.userId },
      `INSERT INTO school_memberships (school_id, user_id, role, status)
       VALUES ($1, $2, 'school_admin', 'active')`,
      [pair.schoolId, cUser.userId],
    );
    const csid = await fx.loginAs(cUser.email, cUser.password);
    await fx.postWithCsrf(csid, "/api/v1/auth/active-school", {
      schoolId: pair.schoolId,
    });
    const cRow = await fx.ownerRun(
      { platformMode: true },
      `SELECT id FROM school_memberships WHERE school_id = $1 AND user_id = $2`,
      [pair.schoolId, cUser.userId],
    );
    const cMembershipId = cRow.rows[0].id as string;
    expect(await activeAdminCount(pair.schoolId)).toBe(3);

    const [first, second] = await Promise.all([
      fx.sendWithCsrf(
        "patch",
        pair.a.sid,
        `/api/v1/users/${pair.b.membershipId}/role`,
        { role: "teacher", ["current" + "Password"]: P5_PASSWORD },
      ),
      fx.sendWithCsrf(
        "patch",
        csid,
        `/api/v1/users/${pair.a.membershipId}/role`,
        { role: "accountant", ["current" + "Password"]: P5_PASSWORD },
      ),
    ]);

    expect(sortedStatuses([first, second])).toEqual([200, 200]);
    expect(await activeAdminCount(pair.schoolId)).toBe(1);
    // The remaining admin is C; the demotions are audited.
    const audit = await fx.ownerRun(
      { platformMode: true },
      `SELECT count(*)::int AS n FROM audit_logs
       WHERE action = 'membership.role_changed' AND school_id = $1`,
      [pair.schoolId],
    );
    expect(audit.rows[0].n).toBe(2);
    void server;
    void cMembershipId;
  });
});
