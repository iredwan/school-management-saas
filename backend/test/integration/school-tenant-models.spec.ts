import { randomBytes, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// P1-04 integration tests: real PostgreSQL behaviour of the tenant foundation
// models (05_Schema.md §3.2) and app.next_number(). Requires DATABASE_URL
// pointing at a database with all migrations applied (throwaway — run as the
// owner role). Since P1-07 every tenant table has ENABLE + FORCE RLS, so even
// the owner role works inside the tenant context (05_Schema.md §6): each
// statement runs in a short transaction that sets app.current_school_id,
// app.current_user_id and app.platform_mode first.

const here = dirname(fileURLToPath(import.meta.url));
const envPath = resolve(here, "../../../.env");
if (existsSync(envPath)) {
  process.loadEnvFile(envPath);
}

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error(
    "DATABASE_URL must be set for the school-tenant-models integration tests",
  );
}

const pool = new pg.Pool({ connectionString });

interface TenantCtx {
  schoolId: string;
  userId: string;
  platformMode: boolean;
}

let tenant: TenantCtx = { schoolId: "", userId: "", platformMode: false };

function setCtx(next: Partial<TenantCtx>): void {
  tenant = { ...tenant, ...next };
}

const SET_CTX = `SELECT set_config('app.current_school_id', $1, true),
                        set_config('app.current_user_id', $2, true),
                        set_config('app.platform_mode', $3, true)`;

async function run(text: string, values?: unknown[]): Promise<pg.QueryResult> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(SET_CTX, [
      tenant.schoolId,
      tenant.userId,
      tenant.platformMode ? "on" : "off",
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
  text: string,
  values?: unknown[],
): Promise<T[]> {
  const result = await run(text, values);
  return result.rows as T[];
}

// Runs fn with RLS switched off for one table inside a transaction that is
// always rolled back — used only to prove behaviours RLS now makes
// unreachable (the audit trigger, the FK delete action).
async function withRlsDisabled<T>(
  table: string,
  fn: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(SET_CTX, [
      tenant.schoolId,
      tenant.userId,
      tenant.platformMode ? "on" : "off",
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

function nextSlug(): string {
  slugCounter += 1;
  return `school-${runId}-${slugCounter}`;
}

async function createUser(
  label: string,
  name = "Tenant Integration User",
): Promise<string> {
  const rows = await q<{ id: string }>(
    `INSERT INTO users (email, name) VALUES ($1, $2) RETURNING id`,
    [`${label}-${runId}@example.com`, name],
  );
  setCtx({ schoolId: "", userId: rows[0].id, platformMode: false });
  return rows[0].id;
}

// A school is inserted with the acting user's id as created_by (the schools
// INSERT policy) and the new id observable through platform support mode, the
// same way the sign-up transaction works with app.current_school_id preset.
async function createSchool(
  createdById: string,
  overrides: { name?: string; slug?: string; locale?: string } = {},
): Promise<string> {
  setCtx({ userId: createdById, platformMode: true });
  const rows = await q<{ id: string }>(
    `INSERT INTO schools (name, slug, created_by, locale)
     VALUES ($1, $2, $3, $4) RETURNING id`,
    [
      overrides.name ?? "Integration School",
      overrides.slug ?? nextSlug(),
      createdById,
      overrides.locale ?? "bn",
    ],
  );
  setCtx({ schoolId: rows[0].id, platformMode: false });
  return rows[0].id;
}

async function waitForClockTick(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 20));
}

beforeAll(async () => {
  const tables = await q<{ count: string }>(
    `SELECT count(*)::text AS count FROM information_schema.tables
     WHERE table_schema = 'public'
       AND table_name IN ('schools', 'school_settings', 'school_memberships',
         'user_invitations', 'number_sequences')`,
  );
  expect(tables[0].count).toBe("5");
});

afterAll(async () => {
  await pool.end();
});

describe("schools", () => {
  it("creates with the documented defaults and a uuidv7 primary key", async () => {
    const creator = await createUser("schools-defaults");
    // Platform support mode makes the inserted row visible to RETURNING.
    setCtx({ platformMode: true });
    const rows = await q<{
      id: string;
      status: string;
      timezone: string;
      locale: string;
      currency: string;
      suspended_at: string | null;
      suspended_reason: string | null;
      version: number;
    }>(
      `INSERT INTO schools (name, slug, created_by)
       VALUES ($1, $2, $3)
       RETURNING id, status, timezone, locale, currency, suspended_at, suspended_reason, version`,
      ["Default School", nextSlug(), creator],
    );
    const row = rows[0];
    expect(row.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(row.status).toBe("pending");
    expect(row.timezone).toBe("Asia/Dhaka");
    expect(row.locale).toBe("bn");
    expect(row.currency).toBe("BDT");
    expect(row.suspended_at).toBeNull();
    expect(row.suspended_reason).toBeNull();
    expect(row.version).toBe(1);
  });

  it("rejects invalid name, slug and locale via CHECK (23514)", async () => {
    const creator = await createUser("schools-checks");

    const shortName = await q(
      `INSERT INTO schools (name, slug, created_by) VALUES ('X', $1, $2)`,
      [nextSlug(), creator],
    ).catch(pgError);
    expect(shortName.code).toBe("23514");

    const longName = await q(
      `INSERT INTO schools (name, slug, created_by) VALUES ($1, $2, $3)`,
      ["x".repeat(151), nextSlug(), creator],
    ).catch(pgError);
    expect(longName.code).toBe("23514");

    for (const slug of ["ab", "UPPER-case", "has space", "under_score"]) {
      const badSlug = await q(
        `INSERT INTO schools (name, slug, created_by) VALUES ('Valid Name', $1, $2)`,
        [slug, creator],
      ).catch(pgError);
      expect(badSlug.code, `slug ${slug}`).toBe("23514");
    }

    const locale = await q(
      `INSERT INTO schools (name, slug, created_by, locale) VALUES ('Valid Name', $1, $2, 'fr')`,
      [nextSlug(), creator],
    ).catch(pgError);
    expect(locale.code).toBe("23514");
  });

  it("enforces unique slug (23505) and the required created_by FK (23503)", async () => {
    const creator = await createUser("schools-unique");
    const slug = nextSlug();
    await createSchool(creator, { slug });

    const duplicate = await q(
      `INSERT INTO schools (name, slug, created_by) VALUES ('Another', $1, $2)`,
      [slug, creator],
    ).catch(pgError);
    expect(duplicate.code).toBe("23505");

    // The schools INSERT policy requires created_by = the acting user; act as
    // the unknown creator so the row reaches the foreign key and fails there.
    const unknownCreator = randomUUID();
    setCtx({ userId: unknownCreator });
    const missingCreator = await q(
      `INSERT INTO schools (name, slug, created_by) VALUES ('Orphan', $1, $2)`,
      [nextSlug(), unknownCreator],
    ).catch(pgError);
    expect(missingCreator.code).toBe("23503");
    setCtx({ userId: creator });
  });

  it("has the status/created_at index for platform listing", async () => {
    const indexes = await q<{ indexdef: string }>(
      `SELECT indexdef FROM pg_indexes WHERE tablename = 'schools'`,
    );
    const defs = indexes.map((row) => row.indexdef).join("\n");
    expect(defs).toContain("(status, created_at DESC)");
  });
});

describe("school_settings", () => {
  it("creates with the documented defaults (school_id primary key)", async () => {
    const creator = await createUser("settings-defaults");
    const schoolId = await createSchool(creator);

    const rows = await q<{
      attendance_edit_window_hours: number;
      allow_payment_self_verify: boolean;
      student_code_format: string;
      cancelled_sessions_count_in_percentage: boolean;
      storage_quota_bytes: string;
      default_grading_scale_id: string | null;
      version: number;
    }>(
      `INSERT INTO school_settings (school_id) VALUES ($1)
       RETURNING attendance_edit_window_hours, allow_payment_self_verify,
                 student_code_format, cancelled_sessions_count_in_percentage,
                 storage_quota_bytes, default_grading_scale_id, version`,
      [schoolId],
    );
    const row = rows[0];
    expect(row.attendance_edit_window_hours).toBe(24);
    expect(row.allow_payment_self_verify).toBe(false);
    expect(row.student_code_format).toBe("YYYY-NNNN");
    expect(row.cancelled_sessions_count_in_percentage).toBe(false);
    expect(row.storage_quota_bytes).toBe("5368709120");
    expect(row.default_grading_scale_id).toBeNull();
    expect(row.version).toBe(1);

    const duplicate = await q(
      `INSERT INTO school_settings (school_id) VALUES ($1)`,
      [schoolId],
    ).catch(pgError);
    expect(duplicate.code).toBe("23505");

    const unknownSchool = randomUUID();
    setCtx({ schoolId: unknownSchool });
    const orphan = await q(
      `INSERT INTO school_settings (school_id) VALUES ($1)`,
      [unknownSchool],
    ).catch(pgError);
    expect(orphan.code).toBe("23503");
    setCtx({ schoolId });
  });

  it("constrains attendance_edit_window_hours to 0..720 (23514)", async () => {
    const creator = await createUser("settings-window");
    const schoolId = await createSchool(creator);

    for (const invalid of [-1, 721]) {
      const error = await q(
        `INSERT INTO school_settings (school_id, attendance_edit_window_hours) VALUES ($1, $2)`,
        [schoolId, invalid],
      ).catch(pgError);
      expect(error.code, `hours ${invalid}`).toBe("23514");
    }

    const boundary = await q<{ attendance_edit_window_hours: number }>(
      `INSERT INTO school_settings (school_id, attendance_edit_window_hours) VALUES ($1, 720)
       RETURNING attendance_edit_window_hours`,
      [schoolId],
    );
    expect(boundary[0].attendance_edit_window_hours).toBe(720);
  });
});

describe("school_memberships", () => {
  it("enforces (school_id, user_id) uniqueness and defaults status to active", async () => {
    const creator = await createUser("memberships-owner");
    const member = await createUser("memberships-member");
    const schoolId = await createSchool(creator);

    const rows = await q<{ id: string; status: string }>(
      `INSERT INTO school_memberships (school_id, user_id, role) VALUES ($1, $2, 'teacher')
       RETURNING id, status`,
      [schoolId, member],
    );
    expect(rows[0].id).toMatch(/^[0-9a-f-]{36}$/);
    expect(rows[0].status).toBe("active");

    const duplicate = await q(
      `INSERT INTO school_memberships (school_id, user_id, role) VALUES ($1, $2, 'accountant')`,
      [schoolId, member],
    ).catch(pgError);
    expect(duplicate.code).toBe("23505");

    const invalidRole = await q(
      `INSERT INTO school_memberships (school_id, user_id, role) VALUES ($1, $2, 'principal')`,
      [schoolId, creator],
    ).catch(pgError);
    expect(invalidRole.code).toBe("22P02");

    // The same user can belong to a second school.
    const secondSchool = await createSchool(creator);
    await q(
      `INSERT INTO school_memberships (school_id, user_id, role) VALUES ($1, $2, 'school_admin')`,
      [secondSchool, member],
    );
  });

  it("exposes the (school_id, id) composite unique required by composite FKs", async () => {
    const indexes = await q<{ indexname: string }>(
      `SELECT indexname FROM pg_indexes
       WHERE schemaname = 'public' AND tablename = 'school_memberships'`,
    );
    const names = indexes.map((row) => row.indexname);
    expect(names).toContain("school_memberships_school_id_id_key");
    expect(names).toContain("school_memberships_school_id_user_id_key");
    expect(names).toContain("school_memberships_user_id_status_idx");
    expect(names).toContain("school_memberships_school_id_role_status_idx");
  });

  it("sets invited_by to NULL when the inviting user is deleted; RESTRICTs user removal; schools cannot be deleted", async () => {
    const creator = await createUser("memberships-fk-owner");
    const inviter = await createUser("memberships-fk-inviter");
    const member = await createUser("memberships-fk-member");
    const schoolId = await createSchool(creator);

    await q(
      `INSERT INTO school_memberships (school_id, user_id, role, invited_by)
       VALUES ($1, $2, 'accountant', $3)`,
      [schoolId, member, inviter],
    );

    await q(`DELETE FROM users WHERE id = $1`, [inviter]);
    const afterDelete = await q<{ invited_by: string | null }>(
      `SELECT invited_by FROM school_memberships WHERE school_id = $1 AND user_id = $2`,
      [schoolId, member],
    );
    expect(afterDelete[0].invited_by).toBeNull();

    // schools have no RLS DELETE policy (archived/suspended, never deleted):
    // the delete matches 0 rows and the school survives.
    const schoolDelete = await run(`DELETE FROM schools WHERE id = $1`, [
      schoolId,
    ]);
    expect(schoolDelete.rowCount).toBe(0);
    const schoolStillThere = await q<{ count: string }>(
      `SELECT count(*)::text AS count FROM schools WHERE id = $1`,
      [schoolId],
    );
    expect(schoolStillThere[0].count).toBe("1");

    const userRestrict = await q(`DELETE FROM users WHERE id = $1`, [
      member,
    ]).catch(pgError);
    expect(userRestrict.code).toBe("23001");
  });
});

describe("user_invitations", () => {
  it("defaults, lower-cased email CHECK and unique token_hash", async () => {
    const creator = await createUser("invitations-owner");
    const schoolId = await createSchool(creator);
    const tokenHash = randomBytes(32);

    const rows = await q<{ id: string; accepted_at: string | null }>(
      `INSERT INTO user_invitations (school_id, email, role, token_hash, invited_by, expires_at)
       VALUES ($1, $2, 'teacher', $3, $4, now() + interval '72 hours')
       RETURNING id, accepted_at, revoked_at`,
      [schoolId, `invitee-${runId}@example.com`, tokenHash, creator],
    );
    expect(rows[0].id).toMatch(/^[0-9a-f-]{36}$/);
    expect(rows[0].accepted_at).toBeNull();

    const duplicateToken = await q(
      `INSERT INTO user_invitations (school_id, email, role, token_hash, invited_by, expires_at)
       VALUES ($1, $2, 'teacher', $3, $4, now() + interval '72 hours')`,
      [schoolId, `other-${runId}@example.com`, tokenHash, creator],
    ).catch(pgError);
    expect(duplicateToken.code).toBe("23505");

    const upperEmail = await q(
      `INSERT INTO user_invitations (school_id, email, role, token_hash, invited_by, expires_at)
       VALUES ($1, $2, 'teacher', $3, $4, now() + interval '72 hours')`,
      [
        schoolId,
        `UPPER-${runId}@example.com`,
        Buffer.from(`invite-${runId}-2`),
        creator,
      ],
    ).catch(pgError);
    expect(upperEmail.code).toBe("23514");

    const unknownSchool = randomUUID();
    setCtx({ schoolId: unknownSchool });
    const orphan = await q(
      `INSERT INTO user_invitations (school_id, email, role, token_hash, invited_by, expires_at)
       VALUES ($1, $2, 'teacher', $3, $4, now() + interval '72 hours')`,
      [
        unknownSchool,
        `orphan-${runId}@example.com`,
        Buffer.from(`invite-${runId}-3`),
        creator,
      ],
    ).catch(pgError);
    expect(orphan.code).toBe("23503");
    setCtx({ schoolId });
  });

  it("allows only one PENDING invitation per (school_id, email) (partial unique)", async () => {
    const creator = await createUser("invitations-partial");
    const schoolId = await createSchool(creator);
    const email = `pending-${runId}@example.com`;

    const first = await q<{ id: string }>(
      `INSERT INTO user_invitations (school_id, email, role, token_hash, invited_by, expires_at)
       VALUES ($1, $2, 'teacher', $3, $4, now() + interval '72 hours') RETURNING id`,
      [schoolId, email, Buffer.from(`pending-${runId}-1`), creator],
    );

    const secondPending = await q(
      `INSERT INTO user_invitations (school_id, email, role, token_hash, invited_by, expires_at)
       VALUES ($1, $2, 'teacher', $3, $4, now() + interval '72 hours')`,
      [schoolId, email, Buffer.from(`pending-${runId}-2`), creator],
    ).catch(pgError);
    expect(secondPending.code).toBe("23505");

    await q(`UPDATE user_invitations SET accepted_at = now() WHERE id = $1`, [
      first[0].id,
    ]);

    await q(
      `INSERT INTO user_invitations (school_id, email, role, token_hash, invited_by, expires_at)
       VALUES ($1, $2, 'teacher', $3, $4, now() + interval '72 hours')`,
      [schoolId, email, Buffer.from(`pending-${runId}-3`), creator],
    );

    await q(
      `UPDATE user_invitations SET revoked_at = now()
       WHERE school_id = $1 AND email = $2 AND accepted_at IS NULL`,
      [schoolId, email],
    );

    await q(
      `INSERT INTO user_invitations (school_id, email, role, token_hash, invited_by, expires_at)
       VALUES ($1, $2, 'teacher', $3, $4, now() + interval '72 hours')`,
      [schoolId, email, Buffer.from(`pending-${runId}-4`), creator],
    );
  });

  it("restricts deleting the inviting user and exposes the composite unique", async () => {
    const creator = await createUser("invitations-fk-owner");
    const inviter = await createUser("invitations-fk-inviter");
    const schoolId = await createSchool(creator);

    await q(
      `INSERT INTO user_invitations (school_id, email, role, token_hash, invited_by, expires_at)
       VALUES ($1, $2, 'accountant', $3, $4, now() + interval '72 hours')`,
      [
        schoolId,
        `fk-${runId}@example.com`,
        Buffer.from(`fk-${runId}`),
        inviter,
      ],
    );

    const restrict = await q(`DELETE FROM users WHERE id = $1`, [
      inviter,
    ]).catch(pgError);
    expect(restrict.code).toBe("23001");

    const indexes = await q<{ indexname: string }>(
      `SELECT indexname FROM pg_indexes
       WHERE schemaname = 'public' AND tablename = 'user_invitations'`,
    );
    const names = indexes.map((row) => row.indexname);
    expect(names).toContain("user_invitations_school_id_id_key");
    expect(names).toContain("user_invitations_token_hash_key");
    expect(names).toContain("user_invitations_school_email_pending_key");
  });
});

describe("number_sequences and app.next_number()", () => {
  it("uses the composite primary key (school_id, key, scope) with defaults", async () => {
    const creator = await createUser("sequences-defaults");
    const schoolId = await createSchool(creator);

    const rows = await q<{ scope: string; next_value: string }>(
      `INSERT INTO number_sequences (school_id, key) VALUES ($1, 'student_code')
       RETURNING scope, next_value`,
      [schoolId],
    );
    expect(rows[0].scope).toBe("");
    expect(rows[0].next_value).toBe("1");

    const duplicate = await q(
      `INSERT INTO number_sequences (school_id, key) VALUES ($1, 'student_code')`,
      [schoolId],
    ).catch(pgError);
    expect(duplicate.code).toBe("23505");

    await q(
      `INSERT INTO number_sequences (school_id, key, scope) VALUES ($1, 'student_code', '2026')`,
      [schoolId],
    );

    const secondSchool = await createSchool(creator);
    await q(
      `INSERT INTO number_sequences (school_id, key) VALUES ($1, 'student_code')`,
      [secondSchool],
    );

    const unknownSchool = randomUUID();
    setCtx({ schoolId: unknownSchool });
    const orphan = await q(
      `INSERT INTO number_sequences (school_id, key) VALUES ($1, 'invoice')`,
      [unknownSchool],
    ).catch(pgError);
    expect(orphan.code).toBe("23503");
    setCtx({ schoolId: secondSchool });
  });

  it("allocates sequential numbers per (school, key, scope), starting at 1", async () => {
    const creator = await createUser("sequences-alloc");
    const schoolId = await createSchool(creator);
    const otherSchoolId = await createSchool(creator);

    const allocate = async (
      school: string,
      key: string,
      scope: string,
    ): Promise<number> => {
      // next_number() is SECURITY INVOKER: RLS applies as the caller, so the
      // tenant context must be the school being allocated for.
      setCtx({ schoolId: school });
      const rows = await q<{ n: string }>(
        `SELECT app.next_number($1, $2, $3)::text AS n`,
        [school, key, scope],
      );
      return Number(rows[0].n);
    };

    expect(await allocate(schoolId, "invoice", "2026")).toBe(1);
    expect(await allocate(schoolId, "invoice", "2026")).toBe(2);
    expect(await allocate(schoolId, "invoice", "2026")).toBe(3);
    expect(await allocate(schoolId, "invoice", "2027")).toBe(1);
    expect(await allocate(schoolId, "receipt", "2026")).toBe(1);
    expect(await allocate(otherSchoolId, "invoice", "2026")).toBe(1);

    setCtx({ schoolId });
    const state = await q<{ next_value: string }>(
      `SELECT next_value FROM number_sequences
       WHERE school_id = $1 AND key = 'invoice' AND scope = '2026'`,
      [schoolId],
    );
    expect(state[0].next_value).toBe("4");
  });

  it("is race-safe under concurrent calls (unique, gap-free 1..N)", async () => {
    const creator = await createUser("sequences-concurrent");
    const schoolId = await createSchool(creator);

    const results = await Promise.all(
      Array.from({ length: 20 }, () =>
        q<{ n: string }>(
          `SELECT app.next_number($1, 'receipt', '2026')::text AS n`,
          [schoolId],
        ),
      ),
    );
    const numbers = results
      .map((rows) => Number(rows[0].n))
      .sort((a, b) => a - b);
    expect(numbers).toEqual(
      Array.from({ length: 20 }, (_, index) => index + 1),
    );
  });

  it("grants EXECUTE to sms_app and revokes it from PUBLIC", async () => {
    const acl = await q<{
      acl: string | null;
      sms_app_exec: boolean;
    }>(
      `SELECT p.proacl::text AS acl,
              has_function_privilege('sms_app', 'app.next_number(uuid,text,text)', 'EXECUTE') AS sms_app_exec
       FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'app' AND p.proname = 'next_number'`,
    );
    expect(acl[0].sms_app_exec).toBe(true);
    expect(acl[0].acl).not.toBeNull();
    expect(acl[0].acl).toContain("sms_app=X/");
    expect(acl[0].acl).not.toMatch(/(^|,)=X\//);
  });
});

describe("auth_sessions.active_school_id FK (deferred from P1-03)", () => {
  it("rejects unknown schools (23503) and nulls the column when the school is deleted", async () => {
    const creator = await createUser("sessions-fk");
    const schoolId = await createSchool(creator);
    const userId = await createUser("sessions-fk-user");

    const insertSession = (activeSchoolId: string): Promise<unknown> =>
      q(
        `INSERT INTO auth_sessions
           (user_id, token_hash, active_school_id, last_seen_at, idle_expires_at, absolute_expires_at, csrf_secret_hash)
         VALUES ($1, $2, $3, now(), now() + interval '1 hour', now() + interval '24 hours', $4)
         RETURNING id`,
        [
          userId,
          Buffer.from(`session-${randomUUID()}`),
          activeSchoolId,
          Buffer.from("csrf"),
        ],
      );

    const unknown = await insertSession(randomUUID()).catch(pgError);
    expect(unknown).toMatchObject({ code: "23503" });

    const rows = await q<{ id: string }>(
      `INSERT INTO auth_sessions
         (user_id, token_hash, active_school_id, last_seen_at, idle_expires_at, absolute_expires_at, csrf_secret_hash)
       VALUES ($1, $2, $3, now(), now() + interval '1 hour', now() + interval '24 hours', $4)
       RETURNING id`,
      [
        userId,
        Buffer.from(`session-${randomUUID()}`),
        schoolId,
        Buffer.from("csrf"),
      ],
    );

    // The FK action stays ON DELETE SET NULL, but schools have no RLS DELETE
    // policy (P1-07), so a plain delete removes 0 rows:
    const blocked = await run(`DELETE FROM schools WHERE id = $1`, [schoolId]);
    expect(blocked.rowCount).toBe(0);

    // Proof of the FK action with RLS temporarily disabled (rolled back):
    const nulled = await withRlsDisabled("schools", async (client) => {
      await client.query(`DELETE FROM schools WHERE id = $1`, [schoolId]);
      const after = await client.query<{ active_school_id: string | null }>(
        `SELECT active_school_id FROM auth_sessions WHERE id = $1`,
        [rows[0].id],
      );
      return after.rows[0]?.active_school_id;
    });
    expect(nulled).toBeNull();

    const catalog = await q<{ confdeltype: string }>(
      `SELECT confdeltype FROM pg_constraint
       WHERE conname = 'auth_sessions_active_school_id_fkey'`,
    );
    expect(catalog[0].confdeltype).toBe("n"); // ON DELETE SET NULL
  });
});

describe("updated_at triggers", () => {
  it("maintains updated_at on all five new tables", async () => {
    const creator = await createUser("triggers-owner");
    const schoolId = await createSchool(creator);
    await q(`INSERT INTO school_settings (school_id) VALUES ($1)`, [schoolId]);
    const membership = await q<{ id: string }>(
      `INSERT INTO school_memberships (school_id, user_id, role) VALUES ($1, $2, 'teacher') RETURNING id`,
      [schoolId, creator],
    );
    const invitation = await q<{ id: string }>(
      `INSERT INTO user_invitations (school_id, email, role, token_hash, invited_by, expires_at)
       VALUES ($1, $2, 'teacher', $3, $4, now() + interval '72 hours') RETURNING id`,
      [
        schoolId,
        `trigger-${runId}@example.com`,
        Buffer.from(`trigger-${runId}`),
        creator,
      ],
    );
    await q(
      `INSERT INTO number_sequences (school_id, key) VALUES ($1, 'admission')`,
      [schoolId],
    );

    await waitForClockTick();
    await q(
      `UPDATE schools SET name = 'Trigger Updated School' WHERE id = $1`,
      [schoolId],
    );
    await q(
      `UPDATE school_settings SET attendance_edit_window_hours = 48 WHERE school_id = $1`,
      [schoolId],
    );
    await q(`UPDATE school_memberships SET role = 'accountant' WHERE id = $1`, [
      membership[0].id,
    ]);
    await q(`UPDATE user_invitations SET role = 'accountant' WHERE id = $1`, [
      invitation[0].id,
    ]);
    await q(
      `UPDATE number_sequences SET next_value = 5 WHERE school_id = $1 AND key = 'admission'`,
      [schoolId],
    );

    for (const [table, where, params] of [
      ["schools", "id = $1", [schoolId]],
      ["school_settings", "school_id = $1", [schoolId]],
      ["school_memberships", "id = $1", [membership[0].id]],
      ["user_invitations", "id = $1", [invitation[0].id]],
      ["number_sequences", "school_id = $1 AND key = 'admission'", [schoolId]],
    ] as const) {
      const rows = await q<{ updated_at: string; created_at: string }>(
        `SELECT updated_at, created_at FROM ${table} WHERE ${where}`,
        params as unknown[],
      );
      expect(
        new Date(rows[0].updated_at).getTime(),
        `${table} updated_at must move past created_at`,
      ).toBeGreaterThan(new Date(rows[0].created_at).getTime());
    }
  });
});
