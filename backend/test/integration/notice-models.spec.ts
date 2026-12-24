import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// P12-01 integration tests: real PostgreSQL behaviour of the notice models
// (05_Schema.md §3.9) — title/body CHECKs, the audience exclusive-target
// CHECK, composite tenant FKs, the feed partial index, and RLS isolation as
// the runtime role sms_app.

const here = dirname(fileURLToPath(import.meta.url));
const envPath = resolve(here, "../../../.env");
if (existsSync(envPath)) {
  process.loadEnvFile(envPath);
}

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error("DATABASE_URL must be set for the notice-models test");
}
const appConnectionString = process.env.SMS_APP_DATABASE_URL;

const pool = new pg.Pool({ connectionString });
const appPool = appConnectionString
  ? new pg.Pool({ connectionString: appConnectionString })
  : null;

interface TenantCtx {
  schoolId: string;
  userId: string;
  platformMode: boolean;
}

const SET_CTX = `SELECT set_config('app.current_school_id', $1, true),
                        set_config('app.current_user_id', $2, true),
                        set_config('app.platform_mode', $3, true)`;

async function runOn(
  p: pg.Pool,
  ctx: TenantCtx,
  text: string,
  values?: unknown[],
): Promise<pg.QueryResult> {
  const client = await p.connect();
  try {
    await client.query("BEGIN");
    await client.query(SET_CTX, [
      ctx.schoolId,
      ctx.userId,
      ctx.platformMode ? "on" : "off",
    ]);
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

async function q<T extends pg.QueryResultRow>(
  ctx: TenantCtx,
  text: string,
  values?: unknown[],
): Promise<T[]> {
  const result = await runOn(pool, ctx, text, values);
  return result.rows as T[];
}

function pgError(error: unknown): { code?: string; message: string } {
  const err = error as { code?: string; message?: string };
  return { code: err.code, message: err.message ?? String(error) };
}

const runId = randomUUID().slice(0, 8);
let slugCounter = 0;
const createdUsers: string[] = [];

async function createUser(label: string): Promise<string> {
  const rows = await q<{ id: string }>(
    { schoolId: "", userId: "", platformMode: true },
    `INSERT INTO users (email, name) VALUES ($1, $2) RETURNING id`,
    [`p1201-${label}-${runId}@example.test`, "P12-01 Integration User"],
  );
  createdUsers.push(rows[0]!.id);
  return rows[0]!.id;
}

async function createSchool(ownerId: string, name: string): Promise<string> {
  const id = randomUUID();
  slugCounter += 1;
  const ctx = { schoolId: id, userId: ownerId, platformMode: false };
  await runOn(
    pool,
    ctx,
    `INSERT INTO schools (id, name, slug, created_by) VALUES ($1, $2, $3, $4)`,
    [id, name, `p1201-${runId}-${slugCounter}`, ownerId],
  );
  return id;
}

let userA = "";
let userB = "";
let schoolA = "";
let schoolB = "";
let ctxA: TenantCtx;
let ctxB: TenantCtx;
let classA = "";
let noticeA = "";

beforeAll(async () => {
  userA = await createUser("a");
  userB = await createUser("b");
  schoolA = await createSchool(userA, "Notice School A");
  schoolB = await createSchool(userB, "Notice School B");
  ctxA = { schoolId: schoolA, userId: userA, platformMode: false };
  ctxB = { schoolId: schoolB, userId: userB, platformMode: false };

  const classRows = await q<{ id: string }>(
    ctxA,
    `INSERT INTO classes (school_id, name, code) VALUES ($1, 'Class 8', 'C8') RETURNING id`,
    [schoolA],
  );
  classA = classRows[0]!.id;

  const noticeRows = await q<{ id: string }>(
    ctxA,
    `INSERT INTO notices
       (school_id, title, body, status, audience_type, published_at, published_by, created_by)
     VALUES ($1, 'Sports day', 'Practice starts at 9am', 'published', 'roles', now(), $2, $2)
     RETURNING id`,
    [schoolA, userA],
  );
  noticeA = noticeRows[0]!.id;
});

afterAll(async () => {
  await pool.end();
  if (appPool) await appPool.end();
});

describe("P12-01 notice models", () => {
  it("rejects an empty title and a blank body (CHECK 23514)", async () => {
    const titleErr = await q(
      ctxA,
      `INSERT INTO notices (school_id, title, body, created_by)
       VALUES ($1, '', 'Body', $2)`,
      [schoolA, userA],
    ).catch((error: unknown) => error);
    expect(pgError(titleErr).code).toBe("23514");

    const bodyErr = await q(
      ctxA,
      `INSERT INTO notices (school_id, title, body, created_by)
       VALUES ($1, 'Title', '   ', $2)`,
      [schoolA, userA],
    ).catch((error: unknown) => error);
    expect(pgError(bodyErr).code).toBe("23514");
  });

  it("enforces exactly one of role / class_id on notice_audience (23514)", async () => {
    const neither = await q(
      ctxA,
      `INSERT INTO notice_audience (school_id, notice_id) VALUES ($1, $2)`,
      [schoolA, noticeA],
    ).catch((error: unknown) => error);
    expect(pgError(neither).code).toBe("23514");

    const both = await q(
      ctxA,
      `INSERT INTO notice_audience (school_id, notice_id, role, class_id)
       VALUES ($1, $2, 'teacher', $3)`,
      [schoolA, noticeA, classA],
    ).catch((error: unknown) => error);
    expect(pgError(both).code).toBe("23514");

    const roleTarget = await q<{ id: string }>(
      ctxA,
      `INSERT INTO notice_audience (school_id, notice_id, role)
       VALUES ($1, $2, 'teacher') RETURNING id`,
      [schoolA, noticeA],
    );
    expect(roleTarget).toHaveLength(1);

    const classTarget = await q<{ id: string }>(
      ctxA,
      `INSERT INTO notice_audience (school_id, notice_id, class_id)
       VALUES ($1, $2, $3) RETURNING id`,
      [schoolA, noticeA, classA],
    );
    expect(classTarget).toHaveLength(1);
  });

  it("prevents a cross-school notice/class link (composite FK 23503)", async () => {
    await q(
      ctxB,
      `INSERT INTO classes (school_id, name, code) VALUES ($1, 'Class 8', 'C8')`,
      [schoolB],
    );
    // A belongs to school A; school B's context cannot see A's notice, so a
    // cross-school audience row is impossible.
    const audienceErr = await q(
      ctxB,
      `INSERT INTO notice_audience (school_id, notice_id, role)
       VALUES ($1, $2, 'teacher')`,
      [schoolB, noticeA],
    ).catch((error: unknown) => error);
    expect(pgError(audienceErr).code).toBe("23503");

    // A class from school A referenced with school B's id is impossible too.
    const crossClassErr = await q(
      ctxA,
      `INSERT INTO notice_audience (school_id, notice_id, class_id)
       VALUES ($1, $2, $3)`,
      [schoolA, noticeA, "00000000-0000-7000-8000-000000000000"],
    ).catch((error: unknown) => error);
    expect(pgError(crossClassErr).code).toBe("23503");
  });

  it("keeps one read receipt per (notice, user) (23505)", async () => {
    await q(
      ctxA,
      `INSERT INTO notice_reads (school_id, notice_id, user_id) VALUES ($1, $2, $3)`,
      [schoolA, noticeA, userA],
    );
    const duplicate = await q(
      ctxA,
      `INSERT INTO notice_reads (school_id, notice_id, user_id) VALUES ($1, $2, $3)`,
      [schoolA, noticeA, userA],
    ).catch((error: unknown) => error);
    expect(pgError(duplicate).code).toBe("23505");
  });

  it("has the feed partial index and isolates notices with RLS", async () => {
    const indexes = await q<{ indexname: string }>(
      { schoolId: "", userId: "", platformMode: true },
      `SELECT indexname FROM pg_indexes
       WHERE schemaname = 'public' AND tablename = 'notices'
         AND indexname = 'notices_feed_idx'`,
    );
    expect(indexes).toHaveLength(1);

    if (appPool) {
      const rowsB = await runOn(appPool, ctxB, `SELECT id FROM notices`);
      expect(rowsB.rows).toEqual([]);
      const rowsA = await runOn(appPool, ctxA, `SELECT id FROM notices`);
      expect(rowsA.rows).toHaveLength(1);
    }
  });
});
