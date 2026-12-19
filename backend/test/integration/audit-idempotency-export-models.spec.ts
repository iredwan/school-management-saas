import { randomBytes, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// P1-06 integration tests: audit_logs (append-only), idempotency_keys and
// report_exports (05_Schema.md §1, §3.10, §5). Requires two connections to the
// SAME migrated throwaway database:
//   DATABASE_URL         -> sms_owner (setup / owner-role probes)
//   SMS_APP_DATABASE_URL -> sms_app   (runtime privilege probes; see README)

const here = dirname(fileURLToPath(import.meta.url));
const envPath = resolve(here, "../../../.env");
if (existsSync(envPath)) {
  process.loadEnvFile(envPath);
}

const ownerUrl = process.env.DATABASE_URL;
const appUrl = process.env.SMS_APP_DATABASE_URL;
if (!ownerUrl) {
  throw new Error(
    "DATABASE_URL must be set for the audit-idempotency-export tests",
  );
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

function setOwnerCtx(next: Partial<TenantCtx>): void {
  ownerCtx = { ...ownerCtx, ...next };
}

const SET_CTX = `SELECT set_config('app.current_school_id', $1, true),
                        set_config('app.current_user_id', $2, true),
                        set_config('app.platform_mode', $3, true)`;

async function runAs<T extends pg.QueryResultRow>(
  pool: pg.Pool,
  ctx: TenantCtx,
  text: string,
  values?: unknown[],
): Promise<pg.QueryResult<T>> {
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
    return result;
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
  const result = await runAs<T>(ownerPool, ownerCtx, text, values);
  return result.rows;
}

async function ownerRun(
  text: string,
  values?: unknown[],
): Promise<pg.QueryResult> {
  return runAs(ownerPool, ownerCtx, text, values);
}

async function appQ<T extends pg.QueryResultRow>(
  text: string,
  values?: unknown[],
): Promise<T[]> {
  const result = await runAs<T>(appPool, appCtx, text, values);
  return result.rows;
}

// Runs fn with RLS switched off for one table inside a transaction that is
// always rolled back — used only to prove the deny_mutation trigger, which
// RLS now masks by matching zero rows.
async function withRlsDisabled<T>(
  table: string,
  fn: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const client = await ownerPool.connect();
  try {
    await client.query("BEGIN");
    await client.query(SET_CTX, [
      ownerCtx.schoolId,
      ownerCtx.userId,
      ownerCtx.platformMode ? "on" : "off",
    ]);
    await client.query(`ALTER TABLE ${table} DISABLE ROW LEVEL SECURITY`);
    const result = await fn(client);
    await client.query("ROLLBACK");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

function pgError(error: unknown): { code?: string; message: string } {
  const err = error as { code?: string; message?: string };
  return { code: err.code, message: err.message ?? String(error) };
}

const runId = randomUUID().slice(0, 8);
let slugCounter = 0;

async function createUser(label: string): Promise<string> {
  const rows = await ownerQ<{ id: string }>(
    `INSERT INTO users (email, name) VALUES ($1, 'P106 Integration User') RETURNING id`,
    [`p106-${label}-${runId}@example.com`],
  );
  setOwnerCtx({ schoolId: "", userId: rows[0].id, platformMode: false });
  return rows[0].id;
}

// Created the way sign-up does it: the acting user is created_by and platform
// support mode makes the new row visible to RETURNING.
async function createSchool(createdById: string): Promise<string> {
  slugCounter += 1;
  setOwnerCtx({ userId: createdById, platformMode: true });
  const rows = await ownerQ<{ id: string }>(
    `INSERT INTO schools (name, slug, created_by) VALUES ('P106 School', $1, $2) RETURNING id`,
    [`p106-school-${runId}-${slugCounter}`, createdById],
  );
  setOwnerCtx({ schoolId: rows[0].id, platformMode: false });
  return rows[0].id;
}

async function waitForClockTick(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 20));
}

beforeAll(async () => {
  const owner = await ownerQ<{ current_user: string }>(`SELECT current_user`);
  expect(
    owner[0].current_user,
    "DATABASE_URL must connect as sms_owner (owner of the migrated schema)",
  ).toBe("sms_owner");

  const tables = await ownerQ<{ count: string }>(
    `SELECT count(*)::text AS count FROM information_schema.tables
     WHERE table_schema = 'public'
       AND table_name IN ('audit_logs', 'idempotency_keys', 'report_exports')`,
  );
  expect(tables[0].count).toBe("3");
});

afterAll(async () => {
  await Promise.all([ownerPool.end(), appPool.end()]);
});

describe("P1-06 catalog", () => {
  it("creates the export_status enum with the documented values", async () => {
    const rows = await ownerQ<{ enumlabel: string }>(
      `SELECT e.enumlabel
       FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
       WHERE t.typname = 'export_status' ORDER BY e.enumsortorder`,
    );
    expect(rows.map((row) => row.enumlabel)).toEqual([
      "processing",
      "ready",
      "failed",
      "expired",
    ]);
  });

  it("gives audit_logs no updated_at column and the documented indexes", async () => {
    const columns = await ownerQ<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'audit_logs'`,
    );
    const names = columns.map((row) => row.column_name);
    expect(names).not.toContain("updated_at");
    expect(names).toEqual(
      expect.arrayContaining([
        "school_id",
        "actor_user_id",
        "actor_role",
        "action",
        "target_type",
        "target_id",
        "summary",
        "ip",
        "request_id",
        "created_at",
      ]),
    );

    const indexes = await ownerQ<{ indexdef: string }>(
      `SELECT indexdef FROM pg_indexes WHERE tablename = 'audit_logs'`,
    );
    const defs = indexes.map((row) => row.indexdef).join("\n");
    expect(defs).toContain("(school_id, created_at DESC, id DESC)");
    expect(defs).toContain("(school_id, action, created_at DESC)");
    expect(defs).toContain("(school_id, actor_user_id, created_at DESC)");
    expect(defs).toContain("(school_id, target_type, target_id)");
  });

  it("has the idempotency_keys and report_exports unique/index definitions", async () => {
    const idempotency = await ownerQ<{ indexdef: string }>(
      `SELECT indexdef FROM pg_indexes WHERE tablename = 'idempotency_keys'`,
    );
    const idempotencyDefs = idempotency.map((row) => row.indexdef).join("\n");
    expect(idempotencyDefs).toContain("UNIQUE INDEX");
    expect(idempotencyDefs).toContain("(school_id, user_id, endpoint, key)");
    expect(idempotencyDefs).toContain("(expires_at)");

    const exports = await ownerQ<{ indexdef: string }>(
      `SELECT indexdef FROM pg_indexes WHERE tablename = 'report_exports'`,
    );
    const exportDefs = exports.map((row) => row.indexdef).join("\n");
    expect(exportDefs).toContain("(school_id, created_at DESC, id DESC)");
  });

  it("binds the immutability and updated_at triggers", async () => {
    const triggers = await ownerQ<{
      tgname: string;
      table: string;
      func: string;
    }>(
      `SELECT t.tgname, c.relname AS table, p.proname AS func
       FROM pg_trigger t
       JOIN pg_class c ON c.oid = t.tgrelid
       JOIN pg_proc p ON p.oid = t.tgfoid
       WHERE NOT t.tgisinternal
         AND t.tgname IN ('audit_logs_deny_mutation',
           'idempotency_keys_set_updated_at', 'report_exports_set_updated_at')`,
    );
    const byName = new Map(triggers.map((row) => [row.tgname, row]));
    expect(byName.get("audit_logs_deny_mutation")).toMatchObject({
      table: "audit_logs",
      func: "deny_mutation",
    });
    expect(byName.get("idempotency_keys_set_updated_at")).toMatchObject({
      table: "idempotency_keys",
      func: "set_updated_at",
    });
    expect(byName.get("report_exports_set_updated_at")).toMatchObject({
      table: "report_exports",
      func: "set_updated_at",
    });
  });

  it("grants sms_app SELECT/INSERT but not UPDATE/DELETE/TRUNCATE on audit_logs", async () => {
    const rows = await ownerQ<{
      can_select: boolean;
      can_insert: boolean;
      can_update: boolean;
      can_delete: boolean;
      can_truncate: boolean;
    }>(
      `SELECT has_table_privilege('sms_app', 'public.audit_logs', 'SELECT') AS can_select,
              has_table_privilege('sms_app', 'public.audit_logs', 'INSERT') AS can_insert,
              has_table_privilege('sms_app', 'public.audit_logs', 'UPDATE') AS can_update,
              has_table_privilege('sms_app', 'public.audit_logs', 'DELETE') AS can_delete,
              has_table_privilege('sms_app', 'public.audit_logs', 'TRUNCATE') AS can_truncate`,
    );
    expect(rows[0]).toEqual({
      can_select: true,
      can_insert: true,
      can_update: false,
      can_delete: false,
      can_truncate: false,
    });
  });
});

describe("audit_logs", () => {
  it("appends a platform-level event with the documented defaults", async () => {
    // A school_id NULL row is only visible (to RETURNING) in platform mode.
    setOwnerCtx({ platformMode: true });
    const rows = await ownerQ<{
      id: string;
      school_id: string | null;
      actor_user_id: string | null;
      actor_role: string | null;
      summary: Record<string, unknown>;
      ip: string | null;
      request_id: string | null;
      created_at: string;
    }>(
      `INSERT INTO audit_logs (action) VALUES ('platform.school_approved')
       RETURNING id, school_id, actor_user_id, actor_role, summary, ip, request_id, created_at`,
    );
    const row = rows[0];
    expect(row.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(row.id[14]).toBe("7"); // uuidv7
    expect(row.school_id).toBeNull();
    expect(row.actor_user_id).toBeNull();
    expect(row.actor_role).toBeNull();
    expect(row.summary).toEqual({});
    expect(row.ip).toBeNull();
    expect(row.request_id).toBeNull();
    expect(Number.isNaN(new Date(row.created_at).getTime())).toBe(false);
    setOwnerCtx({ platformMode: false });
  });

  it("appends a tenant event with actor, target, summary, ip and request id", async () => {
    const actor = await createUser("audit-actor");
    const schoolId = await createSchool(actor);
    const targetId = randomUUID();
    const rows = await ownerQ<{
      id: string;
      school_id: string;
      actor_user_id: string;
      actor_role: string;
      action: string;
      target_type: string;
      target_id: string;
      summary: Record<string, unknown>;
      ip: string;
      request_id: string;
    }>(
      `INSERT INTO audit_logs
         (school_id, actor_user_id, actor_role, action, target_type, target_id, summary, ip, request_id)
       VALUES ($1, $2, 'school_admin', 'payment.verify', 'payment', $3, $4, '192.0.2.10', 'req-1')
       RETURNING id, school_id, actor_user_id, actor_role, action, target_type, target_id, summary, ip, request_id`,
      [schoolId, actor, targetId, JSON.stringify({ paymentId: targetId })],
    );
    expect(rows[0]).toMatchObject({
      school_id: schoolId,
      actor_user_id: actor,
      actor_role: "school_admin",
      action: "payment.verify",
      target_type: "payment",
      target_id: targetId,
      summary: { paymentId: targetId },
      ip: "192.0.2.10",
      request_id: "req-1",
    });
  });

  it("rejects a malformed action or a non-object summary via CHECK (23514)", async () => {
    const badActions = ["payment", "Payment.Verify", "payment..verify", ""];
    for (const action of badActions) {
      const error = await ownerQ(
        `INSERT INTO audit_logs (action) VALUES ($1)`,
        [action],
      ).catch(pgError);
      expect(error.code, `action=${JSON.stringify(action)}`).toBe("23514");
    }

    for (const summary of ["[]", '"text"', "42"]) {
      const error = await ownerQ(
        `INSERT INTO audit_logs (action, summary) VALUES ('student.update', $1::jsonb)`,
        [summary],
      ).catch(pgError);
      expect(error.code, `summary=${summary}`).toBe("23514");
    }
  });

  it("rejects an invalid inet value (22P02)", async () => {
    const error = await ownerQ(
      `INSERT INTO audit_logs (action, ip) VALUES ('auth.login', 'not-an-ip')`,
    ).catch(pgError);
    expect(error.code).toBe("22P02");
  });

  it("enforces the school and actor foreign keys with RESTRICT (23503/23001)", async () => {
    const actor = await createUser("audit-fk");
    // Platform mode lets a row naming a not-yet-known school pass the INSERT
    // policy so the foreign key is what rejects it.
    setOwnerCtx({ platformMode: true });
    const unknownSchool = await ownerQ(
      `INSERT INTO audit_logs (school_id, action) VALUES ($1, 'auth.login')`,
      [randomUUID()],
    ).catch(pgError);
    expect(unknownSchool.code).toBe("23503");

    const unknownActor = await ownerQ(
      `INSERT INTO audit_logs (actor_user_id, action) VALUES ($1, 'auth.login')`,
      [randomUUID()],
    ).catch(pgError);
    expect(unknownActor.code).toBe("23503");

    const schoolId = await createSchool(actor);
    await ownerQ(
      `INSERT INTO audit_logs (school_id, actor_user_id, action) VALUES ($1, $2, 'auth.login')`,
      [schoolId, actor],
    );
    // No RLS DELETE policy on schools: the delete matches 0 rows; the audit
    // row still references it.
    const schoolDelete = await ownerRun(`DELETE FROM schools WHERE id = $1`, [
      schoolId,
    ]);
    expect(schoolDelete.rowCount).toBe(0);
    const actorDelete = await ownerQ(`DELETE FROM users WHERE id = $1`, [
      actor,
    ]).catch(pgError);
    expect(actorDelete.code).toBe("23001");
  });

  it("is append-only for the owner role: RLS matches 0 rows and the trigger still raises (P0001)", async () => {
    const creator = await createUser("audit-append-only");
    const schoolId = await createSchool(creator);
    const rows = await ownerQ<{ id: string }>(
      `INSERT INTO audit_logs (school_id, action, summary)
       VALUES ($1, 'school.update', '{"fields":["name"]}'::jsonb) RETURNING id`,
      [schoolId],
    );
    const id = rows[0].id;

    // No UPDATE/DELETE policy on audit_logs → both match 0 rows.
    const updateResult = await ownerRun(
      `UPDATE audit_logs SET summary = '{}'::jsonb WHERE id = $1`,
      [id],
    );
    expect(updateResult.rowCount).toBe(0);
    const deleteResult = await ownerRun(
      `DELETE FROM audit_logs WHERE id = $1`,
      [id],
    );
    expect(deleteResult.rowCount).toBe(0);

    const stillThere = await ownerQ<{ summary: Record<string, unknown> }>(
      `SELECT summary FROM audit_logs WHERE id = $1`,
      [id],
    );
    expect(stillThere).toHaveLength(1);
    expect(stillThere[0].summary).toEqual({ fields: ["name"] });

    // The deny_mutation trigger is the backstop when RLS does not mask the row
    // (one statement per transaction, because a raised error aborts it).
    const updateTrigger = await withRlsDisabled("audit_logs", (client) =>
      client
        .query(`UPDATE audit_logs SET summary = '{}'::jsonb WHERE id = $1`, [
          id,
        ])
        .catch(pgError),
    );
    expect(updateTrigger.code).toBe("P0001");
    expect(updateTrigger.message).toContain("append-only");

    const deleteTrigger = await withRlsDisabled("audit_logs", (client) =>
      client.query(`DELETE FROM audit_logs WHERE id = $1`, [id]).catch(pgError),
    );
    expect(deleteTrigger.code).toBe("P0001");
  });

  it("lets sms_app append and read but denies UPDATE/DELETE/TRUNCATE (42501)", async () => {
    const creator = await createUser("audit-app");
    const schoolId = await createSchool(creator);
    appCtx = { schoolId, userId: creator, platformMode: false };
    const inserted = await appQ<{ id: string }>(
      `INSERT INTO audit_logs (school_id, actor_user_id, action, request_id)
       VALUES ($1, $2, 'auth.login', 'req-app') RETURNING id`,
      [schoolId, creator],
    );
    const id = inserted[0].id;

    const seen = await appQ<{ count: string }>(
      `SELECT count(*)::text AS count FROM audit_logs WHERE id = $1`,
      [id],
    );
    expect(seen[0].count).toBe("1");

    const updateError = await appQ(
      `UPDATE audit_logs SET action = 'auth.logout' WHERE id = $1`,
      [id],
    ).catch(pgError);
    expect(updateError.code).toBe("42501");

    const deleteError = await appQ(`DELETE FROM audit_logs WHERE id = $1`, [
      id,
    ]).catch(pgError);
    expect(deleteError.code).toBe("42501");

    const truncateError = await appQ(`TRUNCATE public.audit_logs`).catch(
      pgError,
    );
    expect(truncateError.code).toBe("42501");
  });
});

describe("idempotency_keys", () => {
  it("creates with the documented defaults and a uuidv7 primary key", async () => {
    const user = await createUser("idem-defaults");
    const schoolId = await createSchool(user);
    const rows = await ownerQ<{
      id: string;
      school_id: string;
      user_id: string;
      endpoint: string;
      key: string;
      request_hash: Buffer;
      status_code: number | null;
      response_body: unknown;
      locked_at: string | null;
      expires_at: string;
      created_at: string;
      updated_at: string;
    }>(
      `INSERT INTO idempotency_keys (school_id, user_id, endpoint, key, request_hash, expires_at)
       VALUES ($1, $2, 'POST /payments', 'idem-key-1', $3, now() + interval '24 hours')
       RETURNING id, school_id, user_id, endpoint, key, request_hash, status_code,
                 response_body, locked_at, expires_at, created_at, updated_at`,
      [schoolId, user, randomBytes(32)],
    );
    const row = rows[0];
    expect(row.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(row.id[14]).toBe("7");
    expect(row.school_id).toBe(schoolId);
    expect(row.user_id).toBe(user);
    expect(row.request_hash).toBeInstanceOf(Buffer);
    expect(row.status_code).toBeNull();
    expect(row.response_body).toBeNull();
    expect(row.locked_at).toBeNull();
    expect(
      new Date(row.expires_at).getTime() - new Date(row.created_at).getTime(),
    ).toBeGreaterThan(23 * 3600 * 1000);
  });

  it("enforces UNIQUE (school_id, user_id, endpoint, key) (23505)", async () => {
    const user = await createUser("idem-unique");
    const otherUser = await createUser("idem-unique-other");
    const schoolId = await createSchool(user);
    const insert = (userId: string, endpoint: string, key: string) =>
      ownerQ(
        `INSERT INTO idempotency_keys (school_id, user_id, endpoint, key, request_hash, expires_at)
         VALUES ($1, $2, $3, $4, $5, now() + interval '24 hours') RETURNING id`,
        [schoolId, userId, endpoint, key, randomBytes(32)],
      );

    await insert(user, "POST /payments", "dup-key");

    const duplicate = await insert(user, "POST /payments", "dup-key").catch(
      pgError,
    );
    expect(duplicate.code).toBe("23505");

    // Same key on another endpoint, and same key for another user, are distinct.
    await insert(user, "POST /exports", "dup-key");
    await insert(otherUser, "POST /payments", "dup-key");
  });

  it("requires request_hash and expires_at (23502)", async () => {
    const user = await createUser("idem-not-null");
    const schoolId = await createSchool(user);
    const missingHash = await ownerQ(
      `INSERT INTO idempotency_keys (school_id, user_id, endpoint, key, expires_at)
       VALUES ($1, $2, 'POST /payments', 'no-hash', now() + interval '24 hours')`,
      [schoolId, user],
    ).catch(pgError);
    expect(missingHash.code).toBe("23502");

    const missingExpiry = await ownerQ(
      `INSERT INTO idempotency_keys (school_id, user_id, endpoint, key, request_hash)
       VALUES ($1, $2, 'POST /payments', 'no-expiry', $3)`,
      [schoolId, user, randomBytes(32)],
    ).catch(pgError);
    expect(missingExpiry.code).toBe("23502");
  });

  it("enforces the school and user foreign keys with RESTRICT (23503/23001)", async () => {
    const user = await createUser("idem-fk");
    const schoolId = await createSchool(user);
    const unknownUser = await ownerQ(
      `INSERT INTO idempotency_keys (school_id, user_id, endpoint, key, request_hash, expires_at)
       VALUES ($1, $2, 'POST /payments', 'fk-user', $3, now() + interval '24 hours')`,
      [schoolId, randomUUID(), randomBytes(32)],
    ).catch(pgError);
    expect(unknownUser.code).toBe("23503");

    await ownerQ(
      `INSERT INTO idempotency_keys (school_id, user_id, endpoint, key, request_hash, expires_at)
       VALUES ($1, $2, 'POST /payments', 'fk-ok', $3, now() + interval '24 hours')`,
      [schoolId, user, randomBytes(32)],
    );
    const userDelete = await ownerQ(`DELETE FROM users WHERE id = $1`, [
      user,
    ]).catch(pgError);
    expect(userDelete.code).toBe("23001");
    // schools have no RLS DELETE policy: 0 rows matched, the school survives.
    const schoolDelete = await ownerRun(`DELETE FROM schools WHERE id = $1`, [
      schoolId,
    ]);
    expect(schoolDelete.rowCount).toBe(0);
  });
});

describe("report_exports", () => {
  it("creates with the documented defaults (csv / processing)", async () => {
    const user = await createUser("export-defaults");
    const schoolId = await createSchool(user);
    const rows = await ownerQ<{
      id: string;
      school_id: string;
      requested_by: string;
      filters: Record<string, unknown>;
      format: string;
      status: string;
      row_count: number | null;
      file_id: string | null;
      completed_at: string | null;
      expires_at: string | null;
    }>(
      `INSERT INTO report_exports (school_id, requested_by, report_type, filters)
       VALUES ($1, $2, 'fee_collection', '{"academicYearId":"x"}'::jsonb)
       RETURNING id, school_id, requested_by, filters, format, status,
                 row_count, file_id, completed_at, expires_at`,
      [schoolId, user],
    );
    const row = rows[0];
    expect(row.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(row.id[14]).toBe("7");
    expect(row.school_id).toBe(schoolId);
    expect(row.requested_by).toBe(user);
    expect(row.filters).toEqual({ academicYearId: "x" });
    expect(row.format).toBe("csv");
    expect(row.status).toBe("processing");
    expect(row.row_count).toBeNull();
    expect(row.file_id).toBeNull();
    expect(row.completed_at).toBeNull();
    expect(row.expires_at).toBeNull();
  });

  it("requires filters and validates the export_status enum (23502/22P02)", async () => {
    const user = await createUser("export-checks");
    const schoolId = await createSchool(user);

    const missingFilters = await ownerQ(
      `INSERT INTO report_exports (school_id, requested_by, report_type)
       VALUES ($1, $2, 'students')`,
      [schoolId, user],
    ).catch(pgError);
    expect(missingFilters.code).toBe("23502");

    const badStatus = await ownerQ(
      `INSERT INTO report_exports (school_id, requested_by, report_type, filters, status)
       VALUES ($1, $2, 'students', '{}'::jsonb, 'done')`,
      [schoolId, user],
    ).catch(pgError);
    expect(badStatus.code).toBe("22P02");
  });

  it("enforces the school and requested_by foreign keys with RESTRICT (23503/23001)", async () => {
    const user = await createUser("export-fk");
    const schoolId = await createSchool(user);
    const unknownRequester = await ownerQ(
      `INSERT INTO report_exports (school_id, requested_by, report_type, filters)
       VALUES ($1, $2, 'students', '{}'::jsonb)`,
      [schoolId, randomUUID()],
    ).catch(pgError);
    expect(unknownRequester.code).toBe("23503");

    await ownerQ(
      `INSERT INTO report_exports (school_id, requested_by, report_type, filters)
       VALUES ($1, $2, 'students', '{}'::jsonb)`,
      [schoolId, user],
    );
    const userDelete = await ownerQ(`DELETE FROM users WHERE id = $1`, [
      user,
    ]).catch(pgError);
    expect(userDelete.code).toBe("23001");
  });
});

describe("updated_at triggers", () => {
  it("maintains updated_at on idempotency_keys and report_exports", async () => {
    const user = await createUser("trigger-owner");
    const schoolId = await createSchool(user);
    const idem = await ownerQ<{ id: string }>(
      `INSERT INTO idempotency_keys (school_id, user_id, endpoint, key, request_hash, expires_at)
       VALUES ($1, $2, 'POST /payments', 'trigger-key', $3, now() + interval '24 hours') RETURNING id`,
      [schoolId, user, randomBytes(32)],
    );
    const report = await ownerQ<{ id: string }>(
      `INSERT INTO report_exports (school_id, requested_by, report_type, filters)
       VALUES ($1, $2, 'students', '{}'::jsonb) RETURNING id`,
      [schoolId, user],
    );

    await waitForClockTick();
    await ownerQ(
      `UPDATE idempotency_keys SET status_code = 201, response_body = $2::jsonb WHERE id = $1`,
      [idem[0].id, JSON.stringify({ ok: true })],
    );
    await ownerQ(
      `UPDATE report_exports SET status = 'ready', row_count = 12 WHERE id = $1`,
      [report[0].id],
    );

    for (const [table, id] of [
      ["idempotency_keys", idem[0].id],
      ["report_exports", report[0].id],
    ] as const) {
      const rows = await ownerQ<{ updated_at: string; created_at: string }>(
        `SELECT updated_at, created_at FROM ${table} WHERE id = $1`,
        [id],
      );
      expect(
        new Date(rows[0].updated_at).getTime(),
        `${table} updated_at must move past created_at`,
      ).toBeGreaterThan(new Date(rows[0].created_at).getTime());
    }
  });
});
