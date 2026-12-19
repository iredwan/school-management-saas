import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// P1-05 integration tests: runtime role privileges (05_Schema.md 1, 2.4 #3)
// and the enrollment_status / admission_status / promotion_outcome enums.
// Requires two connections to the SAME migrated throwaway database:
//   DATABASE_URL         -> sms_owner (setup / catalog inspection)
//   SMS_APP_DATABASE_URL -> sms_app   (privilege probes; see README)

const here = dirname(fileURLToPath(import.meta.url));
const envPath = resolve(here, "../../../.env");
if (existsSync(envPath)) {
  process.loadEnvFile(envPath);
}

const ownerUrl = process.env.DATABASE_URL;
const appUrl = process.env.SMS_APP_DATABASE_URL;
if (!ownerUrl) {
  throw new Error("DATABASE_URL must be set for the roles-grants tests");
}
if (!appUrl) {
  throw new Error(
    "SMS_APP_DATABASE_URL must be set (same database as DATABASE_URL, connected as sms_app)",
  );
}

const ownerPool = new pg.Pool({ connectionString: ownerUrl });
const appPool = new pg.Pool({ connectionString: appUrl });

// Since P1-07 all tenant tables have ENABLE + FORCE RLS: every statement runs
// in a short transaction that sets the tenant context first (05_Schema §6).
interface TenantCtx {
  schoolId: string;
  userId: string;
  platformMode: boolean;
}

let ownerCtx: TenantCtx = { schoolId: "", userId: "", platformMode: false };
let appCtx: TenantCtx = { schoolId: "", userId: "", platformMode: false };

const SET_CTX = `SELECT set_config('app.current_school_id', $1, true),
                        set_config('app.current_user_id', $2, true),
                        set_config('app.platform_mode', $3, true)`;

async function runAs<T extends pg.QueryResultRow>(
  pool: pg.Pool,
  ctx: TenantCtx,
  text: string,
  values?: unknown[],
): Promise<T[]> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(SET_CTX, [
      ctx.schoolId,
      ctx.userId,
      ctx.platformMode ? "on" : "off",
    ]);
    const result = await client.query<T>(text, values as unknown[]);
    await client.query("COMMIT");
    return result.rows;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

async function ownerQ<T extends pg.QueryResultRow>(
  text: string,
  values?: unknown[],
): Promise<T[]> {
  return runAs<T>(ownerPool, ownerCtx, text, values);
}

async function appQ<T extends pg.QueryResultRow>(
  text: string,
  values?: unknown[],
): Promise<T[]> {
  return runAs<T>(appPool, appCtx, text, values);
}

function pgError(error: unknown): { code?: string; message: string } {
  const err = error as { code?: string; message?: string };
  return { code: err.code, message: err.message ?? String(error) };
}

const runId = randomUUID().slice(0, 8);

beforeAll(async () => {
  const owner = await ownerQ<{ current_user: string }>(`SELECT current_user`);
  expect(
    owner[0].current_user,
    "DATABASE_URL must connect as sms_owner (owner of the migrated schema)",
  ).toBe("sms_owner");
});

afterAll(async () => {
  await Promise.all([ownerPool.end(), appPool.end()]);
});

describe("sms_app role", () => {
  it("is a login role with NOSUPERUSER, NOCREATEDB, NOCREATEROLE and NOBYPASSRLS", async () => {
    const rows = await ownerQ<{
      rolcanlogin: boolean;
      rolsuper: boolean;
      rolbypassrls: boolean;
      rolcreatedb: boolean;
      rolcreaterole: boolean;
    }>(
      `SELECT rolcanlogin, rolsuper, rolbypassrls, rolcreatedb, rolcreaterole
       FROM pg_roles WHERE rolname = 'sms_app'`,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      rolcanlogin: true,
      rolsuper: false,
      rolbypassrls: false,
      rolcreatedb: false,
      rolcreaterole: false,
    });
  });

  it("owns no tables in public or app", async () => {
    const rows = await ownerQ<{ count: string }>(
      `SELECT count(*)::text AS count
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       JOIN pg_roles r ON r.oid = c.relowner
       WHERE r.rolname = 'sms_app' AND n.nspname IN ('public', 'app')`,
    );
    expect(rows[0].count).toBe("0");
  });

  it("connects to the same database as the owner connection", async () => {
    const ownerDb = await ownerQ<{ db: string }>(
      `SELECT current_database() AS db`,
    );
    const app = await appQ<{ current_user: string; db: string }>(
      `SELECT current_user, current_database() AS db`,
    );
    expect(app[0].current_user).toBe("sms_app");
    expect(app[0].db).toBe(ownerDb[0].db);
  });
});

describe("sms_app privileges", () => {
  it("can SELECT, INSERT, UPDATE and DELETE granted tables", async () => {
    const ownerUser = await ownerQ<{ id: string }>(
      `INSERT INTO users (email, name) VALUES ($1, 'Owner Created') RETURNING id`,
      [`p105-owner-${runId}@example.com`],
    );

    const seen = await appQ<{ id: string; name: string }>(
      `SELECT id, name FROM users WHERE id = $1`,
      [ownerUser[0].id],
    );
    expect(seen).toHaveLength(1);
    expect(seen[0].name).toBe("Owner Created");

    await appQ(`UPDATE users SET name = 'App Updated' WHERE id = $1`, [
      ownerUser[0].id,
    ]);

    const inserted = await appQ<{ id: string }>(
      `INSERT INTO users (email, name) VALUES ($1, 'App Created') RETURNING id`,
      [`p105-app-${runId}@example.com`],
    );
    await appQ(`DELETE FROM users WHERE id = $1`, [inserted[0].id]);
  });

  it("can execute app.next_number() (schema usage + function EXECUTE + table DML)", async () => {
    const creator = await ownerQ<{ id: string }>(
      `INSERT INTO users (email, name) VALUES ($1, 'Sequence Owner') RETURNING id`,
      [`p105-seq-${runId}@example.com`],
    );
    ownerCtx = { schoolId: "", userId: creator[0].id, platformMode: true };
    const school = await ownerQ<{ id: string }>(
      `INSERT INTO schools (name, slug, created_by) VALUES ('Grant School', $1, $2) RETURNING id`,
      [`p105-grant-${runId}`, creator[0].id],
    );
    ownerCtx = {
      schoolId: school[0].id,
      userId: creator[0].id,
      platformMode: false,
    };
    // next_number() is SECURITY INVOKER: the runtime role calls it inside its
    // own tenant context.
    appCtx = {
      schoolId: school[0].id,
      userId: creator[0].id,
      platformMode: false,
    };

    const first = await appQ<{ n: string }>(
      `SELECT app.next_number($1, 'receipt', 'p105')::text AS n`,
      [school[0].id],
    );
    const second = await appQ<{ n: string }>(
      `SELECT app.next_number($1, 'receipt', 'p105')::text AS n`,
      [school[0].id],
    );
    expect(first[0].n).toBe("1");
    expect(second[0].n).toBe("2");
  });

  it("cannot create, alter, truncate or drop tables (42501)", async () => {
    const attempts: Array<[string, string]> = [
      ["create table", `CREATE TABLE public.__p105_probe (id int)`],
      ["create schema", `CREATE SCHEMA __p105_probe`],
      ["alter table", `ALTER TABLE public.users ADD COLUMN __probe int`],
      ["drop table", `DROP TABLE public.users`],
      ["truncate users", `TRUNCATE public.users`],
      ["truncate auth_sessions", `TRUNCATE public.auth_sessions`],
    ];

    for (const [label, sql] of attempts) {
      const error = await appQ(sql).catch(pgError);
      expect(error.code, label).toBe("42501");
    }

    // The failed DROP TABLE must not have touched the table.
    const stillThere = await ownerQ<{ count: string }>(
      `SELECT count(*)::text AS count FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name = 'users'`,
    );
    expect(stillThere[0].count).toBe("1");
  });

  it("grants default privileges on tables, sequences and app functions created later by sms_owner", async () => {
    try {
      await ownerQ(`CREATE TABLE public.__p105_default_probe (id int)`);
      await ownerQ(`CREATE SEQUENCE public.__p105_default_seq`);
      await ownerQ(
        `CREATE FUNCTION app.__p105_default_fn() RETURNS int LANGUAGE sql AS 'SELECT 1'`,
      );
      await ownerQ(
        `REVOKE ALL ON FUNCTION app.__p105_default_fn() FROM PUBLIC`,
      );

      const tablePrivs = await ownerQ<{
        can_select: boolean;
        can_insert: boolean;
        can_update: boolean;
        can_delete: boolean;
      }>(
        `SELECT has_table_privilege('sms_app', 'public.__p105_default_probe', 'SELECT') AS can_select,
                has_table_privilege('sms_app', 'public.__p105_default_probe', 'INSERT') AS can_insert,
                has_table_privilege('sms_app', 'public.__p105_default_probe', 'UPDATE') AS can_update,
                has_table_privilege('sms_app', 'public.__p105_default_probe', 'DELETE') AS can_delete`,
      );
      expect(tablePrivs[0]).toEqual({
        can_select: true,
        can_insert: true,
        can_update: true,
        can_delete: true,
      });
      expect(
        (
          await ownerQ<{ ok: boolean }>(
            `SELECT has_table_privilege('sms_app', 'public.__p105_default_probe', 'TRUNCATE') AS ok`,
          )
        )[0].ok,
      ).toBe(false);

      const seqPrivs = await ownerQ<{
        usage: boolean;
        select: boolean;
      }>(
        `SELECT has_sequence_privilege('sms_app', 'public.__p105_default_seq', 'USAGE') AS usage,
                has_sequence_privilege('sms_app', 'public.__p105_default_seq', 'SELECT') AS select`,
      );
      expect(seqPrivs[0]).toEqual({ usage: true, select: true });

      const fnPriv = await ownerQ<{ ok: boolean }>(
        `SELECT has_function_privilege('sms_app', 'app.__p105_default_fn()', 'EXECUTE') AS ok`,
      );
      expect(fnPriv[0].ok).toBe(true);

      // The runtime role can actually use the new objects.
      await appQ(`INSERT INTO public.__p105_default_probe (id) VALUES (1)`);
      const nextSeq = await appQ<{ n: string }>(
        `SELECT nextval('public.__p105_default_seq')::text AS n`,
      );
      expect(nextSeq[0].n).toBe("1");
      const fnResult = await appQ<{ n: number }>(
        `SELECT app.__p105_default_fn() AS n`,
      );
      expect(fnResult[0].n).toBe(1);
    } finally {
      await ownerQ(`DROP FUNCTION IF EXISTS app.__p105_default_fn()`).catch(
        () => undefined,
      );
      await ownerQ(`DROP SEQUENCE IF EXISTS public.__p105_default_seq`).catch(
        () => undefined,
      );
      await ownerQ(`DROP TABLE IF EXISTS public.__p105_default_probe`).catch(
        () => undefined,
      );
    }
  });
});

describe("domain enums (P1-05)", () => {
  it("exist in PostgreSQL with the documented values", async () => {
    const expected: Record<string, string[]> = {
      enrollment_status: [
        "active",
        "promoted",
        "completed",
        "withdrawn",
        "repeated",
      ],
      admission_status: [
        "draft",
        "submitted",
        "under_review",
        "approved",
        "rejected",
      ],
      promotion_outcome: ["promoted", "repeated", "skipped", "error"],
    };

    for (const [name, values] of Object.entries(expected)) {
      const rows = await ownerQ<{ enumlabel: string }>(
        `SELECT e.enumlabel
         FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
         WHERE t.typname = $1 ORDER BY e.enumsortorder`,
        [name],
      );
      expect(
        rows.map((row) => row.enumlabel),
        name,
      ).toEqual(values);
    }
  });
});
