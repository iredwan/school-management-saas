import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  PrismaService,
  buildPrismaClientOptions,
} from "../../src/database/prisma.service.js";
import { currentTenantSettings } from "../../src/database/tenant-raw.js";

// P1-08 integration tests: PrismaService + forTenant() extension +
// tenantTransaction() against real PostgreSQL with forced RLS (P1-07).
// Requires two connections to the SAME migrated throwaway database:
//   DATABASE_URL         -> sms_owner (fixtures)
//   SMS_APP_DATABASE_URL -> sms_app   (the PrismaService runtime connection)

const here = dirname(fileURLToPath(import.meta.url));
const envPath = resolve(here, "../../../.env");
if (existsSync(envPath)) {
  process.loadEnvFile(envPath);
}

const ownerUrl = process.env.DATABASE_URL;
const appUrl = process.env.SMS_APP_DATABASE_URL;
if (!ownerUrl) {
  throw new Error(
    "DATABASE_URL must be set for the tenant-client integration tests",
  );
}
if (!appUrl) {
  throw new Error(
    "SMS_APP_DATABASE_URL must be set (same database as DATABASE_URL, connected as sms_app)",
  );
}

const ownerPool = new pg.Pool({ connectionString: ownerUrl });

interface Ctx {
  schoolId?: string;
  userId?: string;
}

const SET_CTX = `SELECT set_config('app.current_school_id', $1, true),
                        set_config('app.current_user_id', $2, true)`;

async function ownerRun(
  ctx: Ctx,
  text: string,
  values?: unknown[],
): Promise<pg.QueryResult> {
  const client = await ownerPool.connect();
  try {
    await client.query("BEGIN");
    await client.query(SET_CTX, [ctx.schoolId ?? "", ctx.userId ?? ""]);
    const result = await client.query(text, values as unknown[]);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

const runId = randomUUID().slice(0, 8);

const fx = {
  userA: "",
  userB: "",
  schoolA: "",
  schoolB: "",
};

const ctxA: Ctx = {};

let service: PrismaService;

function keyData(schoolId: string, userId: string, key: string) {
  return {
    schoolId,
    userId,
    endpoint: "POST /payments",
    key,
    requestHash: Buffer.from(`p108-hash-${key}`),
    expiresAt: new Date(Date.now() + 24 * 3600 * 1000),
  };
}

beforeAll(async () => {
  const owner = await ownerRun({}, `SELECT current_user`);
  expect(owner.rows[0].current_user).toBe("sms_owner");

  const mkUser = async (label: string): Promise<string> => {
    const result = await ownerRun(
      {},
      `INSERT INTO users (email, name) VALUES ($1, 'P108 User') RETURNING id`,
      [`p108-${label}-${runId}@example.com`],
    );
    return result.rows[0].id as string;
  };
  fx.userA = await mkUser("school-a-admin");
  fx.userB = await mkUser("school-b-admin");
  fx.schoolA = randomUUID();
  fx.schoolB = randomUUID();

  for (const [schoolId, userId, label] of [
    [fx.schoolA, fx.userA, "a"],
    [fx.schoolB, fx.userB, "b"],
  ] as const) {
    await ownerRun(
      { schoolId, userId },
      `INSERT INTO schools (id, name, slug, created_by) VALUES ($1, $2, $3, $4)`,
      [
        schoolId,
        `P108 School ${label.toUpperCase()}`,
        `p108-${label}-${runId}`,
        userId,
      ],
    );
    await ownerRun(
      { schoolId, userId },
      `INSERT INTO school_settings (school_id) VALUES ($1)`,
      [schoolId],
    );
    await ownerRun(
      { schoolId, userId },
      `INSERT INTO school_memberships (school_id, user_id, role) VALUES ($1, $2, 'school_admin')`,
      [schoolId, userId],
    );
    await ownerRun(
      { schoolId, userId },
      `INSERT INTO audit_logs (school_id, actor_user_id, action) VALUES ($1, $2, 'student.create')`,
      [schoolId, userId],
    );
  }
  ctxA.schoolId = fx.schoolA;
  ctxA.userId = fx.userA;

  service = new PrismaService(
    buildPrismaClientOptions({ DATABASE_URL: appUrl }),
  );
});

afterAll(async () => {
  await service.$disconnect();
  await ownerPool.end();
});

describe("P1-08 — fail-closed without context", () => {
  it("the base client sees 0 rows in every tenant table", async () => {
    expect(await service.schoolSetting.findMany()).toEqual([]);
    expect(await service.school.findMany()).toEqual([]);
    expect(await service.schoolMembership.findMany()).toEqual([]);
    expect(await service.auditLog.findMany()).toEqual([]);
    expect(await service.idempotencyKey.findMany()).toEqual([]);
  });

  it("global tables (no school_id, no RLS) still work without context", async () => {
    const users = await service.user.findMany({ take: 1 });
    expect(users).toHaveLength(1);
  });

  it("forTenant with an empty context also matches no rows", async () => {
    expect(await service.forTenant({}).schoolSetting.findMany()).toEqual([]);
  });
});

describe("P1-08 — forTenant() tenant scoping", () => {
  it("ctx A reads only school A and cannot read school B", async () => {
    const a = service.forTenant(ctxA);

    const settings = await a.schoolSetting.findMany();
    expect(settings.map((row) => row.schoolId)).toEqual([fx.schoolA]);

    expect(
      await a.schoolSetting.findUnique({ where: { schoolId: fx.schoolB } }),
    ).toBeNull();

    const schools = await a.school.findMany();
    expect(schools.map((row) => row.id)).toEqual([fx.schoolA]);

    const audits = await a.auditLog.findMany();
    expect(audits.length).toBeGreaterThanOrEqual(1);
    expect(audits.every((row) => row.schoolId === fx.schoolA)).toBe(true);
  });

  it("a user context alone lists only the user's own memberships and schools", async () => {
    const userOnly = service.forTenant({ userId: fx.userA });
    const memberships = await userOnly.schoolMembership.findMany();
    expect(memberships.map((row) => row.schoolId)).toEqual([fx.schoolA]);
    const schools = await userOnly.school.findMany();
    expect(schools.map((row) => row.id)).toEqual([fx.schoolA]);
  });

  it("rejects a cross-tenant create and writes nothing (RLS)", async () => {
    const key = `p108-cross-${runId}`;
    const error = await service
      .forTenant(ctxA)
      .idempotencyKey.create({
        data: keyData(fx.schoolB, fx.userB, key),
      })
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(Error);
    // The adapter maps the PostgreSQL 42501 to P2039 (ADR-012 §7).
    expect((error as { code?: string }).code).toBe("P2039");

    const rows = await ownerRun(
      { schoolId: fx.schoolB, userId: fx.userB },
      `SELECT count(*)::int AS count FROM idempotency_keys WHERE school_id = $1 AND key = $2`,
      [fx.schoolB, key],
    );
    expect(rows.rows[0].count).toBe(0);
  });

  it("never leaks a context across pooled connections (parallel A/B calls)", async () => {
    const sequence = Array.from({ length: 24 }, (_, index) =>
      index % 2 === 0 ? fx.schoolA : fx.schoolB,
    );
    const results = await Promise.all(
      sequence.map((schoolId) =>
        service
          .forTenant({ schoolId })
          .schoolSetting.findMany()
          .then((rows) => rows.map((row) => row.schoolId)),
      ),
    );
    results.forEach((visible, index) => {
      expect(visible, `call ${index}`).toEqual([sequence[index]]);
    });
  });
});

describe("P1-08 — context is transaction-local (set, then cleared)", () => {
  it("sets the context inside tenantTransaction and clears it afterwards", async () => {
    const inside = await service.tenantTransaction(ctxA, (tx) =>
      currentTenantSettings(tx),
    );
    expect(inside).toEqual({
      schoolId: fx.schoolA,
      userId: fx.userA,
      platformMode: false,
    });

    const after = await currentTenantSettings(service);
    expect(after).toEqual({
      schoolId: null,
      userId: null,
      platformMode: false,
    });
  });

  it("a forTenant() call leaves no context on the pool", async () => {
    await service.forTenant(ctxA).schoolSetting.findMany();
    expect(await currentTenantSettings(service)).toEqual({
      schoolId: null,
      userId: null,
      platformMode: false,
    });
    expect(await service.schoolSetting.findMany()).toEqual([]);
  });
});

describe("P1-08 — tenantTransaction()", () => {
  it("commits the unit of work inside the tenant context", async () => {
    const key = `p108-tx-ok-${runId}`;
    const created = await service.tenantTransaction(ctxA, (tx) =>
      tx.idempotencyKey.create({ data: keyData(fx.schoolA, fx.userA, key) }),
    );
    expect(created.schoolId).toBe(fx.schoolA);
    expect(created.key).toBe(key);
  });

  it("rolls the whole transaction back when the callback throws", async () => {
    const key = `p108-tx-rollback-${runId}`;
    await expect(
      service.tenantTransaction(ctxA, async (tx) => {
        await tx.idempotencyKey.create({
          data: keyData(fx.schoolA, fx.userA, key),
        });
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");

    const rows = await ownerRun(
      { schoolId: fx.schoolA, userId: fx.userA },
      `SELECT count(*)::int AS count FROM idempotency_keys WHERE school_id = $1 AND key = $2`,
      [fx.schoolA, key],
    );
    expect(rows.rows[0].count).toBe(0);
  });

  it("raw calls inside the transaction see the tenant context", async () => {
    const before = await service.tenantTransaction(ctxA, (tx) =>
      currentTenantSettings(tx),
    );
    expect(before.schoolId).toBe(fx.schoolA);
    const rows = await service.tenantTransaction(ctxA, (tx) =>
      tx.auditLog.findMany(),
    );
    expect(rows.every((row) => row.schoolId === fx.schoolA)).toBe(true);
  });
});

describe("P1-08 — platform support mode", () => {
  it("reads every tenant but cannot write tenant data", async () => {
    const platform = service.forTenant({ platformMode: true });

    const settings = await platform.schoolSetting.findMany();
    const visibleSchools = settings.map((row) => row.schoolId);
    expect(visibleSchools).toEqual(
      expect.arrayContaining([fx.schoolA, fx.schoolB]),
    );

    const updated = await platform.schoolSetting.updateMany({
      where: { schoolId: fx.schoolB },
      data: { attendanceEditWindowHours: 999 },
    });
    expect(updated.count).toBe(0);

    const created = await platform.idempotencyKey
      .create({
        data: keyData(fx.schoolA, fx.userA, `p108-platform-${runId}`),
      })
      .catch((caught: unknown) => caught);
    expect(created).toBeInstanceOf(Error);
    expect((created as { code?: string }).code).toBe("P2039");

    const after = await ownerRun(
      { schoolId: fx.schoolB, userId: fx.userB },
      `SELECT attendance_edit_window_hours AS hours FROM school_settings WHERE school_id = $1`,
      [fx.schoolB],
    );
    expect(after.rows[0].hours).toBe(24);
  });
});
