import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// P1-03 integration tests: real PostgreSQL behaviour of the global auth &
// identity models (05_Schema.md §3.1). Requires DATABASE_URL pointing at a
// database with all migrations applied (throwaway — see the run commands in
// docs/06_Plan.md progress log).

const here = dirname(fileURLToPath(import.meta.url));
const envPath = resolve(here, "../../../.env");
if (existsSync(envPath)) {
  process.loadEnvFile(envPath);
}

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error(
    "DATABASE_URL must be set for the auth-models integration tests",
  );
}

const pool = new pg.Pool({ connectionString });

async function q<T extends pg.QueryResultRow>(
  text: string,
  values?: unknown[],
): Promise<T[]> {
  const result = await pool.query<T>(text, values as unknown[]);
  return result.rows;
}

function pgError(error: unknown): { code?: string; message: string } {
  const err = error as { code?: string; message?: string };
  return { code: err.code, message: err.message ?? String(error) };
}

const runId = randomUUID().slice(0, 8);

async function createUser(
  email: string,
  name = "Integration User",
): Promise<string> {
  const rows = await q<{ id: string }>(
    `INSERT INTO users (email, name) VALUES ($1, $2) RETURNING id`,
    [email, name],
  );
  return rows[0].id;
}

beforeAll(async () => {
  const tables = await q<{ count: string }>(
    `SELECT count(*)::text AS count FROM information_schema.tables
     WHERE table_schema = 'public' AND table_name = 'users'`,
  );
  expect(tables[0].count).toBe("1");
});

afterAll(async () => {
  await pool.end();
});

describe("users", () => {
  it("creates with defaults and a uuidv7 primary key", async () => {
    const rows = await q<{
      id: string;
      status: string;
      platform_role: string;
      locale: string;
      email_verified_at: string | null;
    }>(
      `INSERT INTO users (email, name) VALUES ($1, $2)
       RETURNING id, status, platform_role, locale, email_verified_at`,
      [`user-${runId}@example.com`, "Integration User"],
    );
    const row = rows[0];
    expect(row.status).toBe("active");
    expect(row.platform_role).toBe("none");
    expect(row.locale).toBe("bn");
    expect(row.email_verified_at).toBeNull();
    expect(row.id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("uses the user_status enum (active | disabled), not school_status", async () => {
    const column = await q<{ udt_name: string }>(
      `SELECT udt_name FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'status'`,
    );
    expect(column[0].udt_name).toBe("user_status");

    const userId = await createUser(`enum-${runId}@example.com`, "Enum User");
    await q(`UPDATE users SET status = 'disabled' WHERE id = $1`, [userId]);

    const invalid = await q(
      `INSERT INTO users (email, name, status) VALUES ($1, $2, 'pending')`,
      [`enum2-${runId}@example.com`, "Enum User 2"],
    ).catch(pgError);
    expect(invalid.code).toBe("22P02");
  });

  it("rejects non-lower-cased email via CHECK (23514)", async () => {
    const error = await q(`INSERT INTO users (email, name) VALUES ($1, $2)`, [
      `UPPER-${runId}@example.com`,
      "X",
    ]).catch(pgError);
    expect(error.code).toBe("23514");
  });

  it("rejects duplicate emails (23505)", async () => {
    await createUser(`dup-${runId}@example.com`, "First");
    const error = await q(`INSERT INTO users (email, name) VALUES ($1, $2)`, [
      `dup-${runId}@example.com`,
      "Second",
    ]).catch(pgError);
    expect(error.code).toBe("23505");
  });

  it("enforces name length and locale CHECKs (23514)", async () => {
    const long = await q(`INSERT INTO users (email, name) VALUES ($1, $2)`, [
      `long-${runId}@example.com`,
      "x".repeat(121),
    ]).catch(pgError);
    expect(long.code).toBe("23514");

    const locale = await q(
      `INSERT INTO users (email, name, locale) VALUES ($1, $2, 'fr')`,
      [`locale-${runId}@example.com`, "L"],
    ).catch(pgError);
    expect(locale.code).toBe("23514");
  });
});

describe("password_credentials", () => {
  it("uses user_id as primary key with a default timestamp and cascades on user delete", async () => {
    const userId = await createUser(`pw-${runId}@example.com`, "PW User");
    await q(
      `INSERT INTO password_credentials (user_id, password_hash) VALUES ($1, $2)`,
      [userId, "$argon2id$v=19$m=65536,t=3,p=4$c2FsdA$aGFzaA"],
    );

    const read = await q<{
      password_hash: string;
      password_changed_at: string;
    }>(
      `SELECT password_hash, password_changed_at FROM password_credentials WHERE user_id = $1`,
      [userId],
    );
    expect(read[0].password_hash).toContain("argon2id");
    expect(read[0].password_changed_at).toBeTruthy();

    const duplicate = await q(
      `INSERT INTO password_credentials (user_id, password_hash) VALUES ($1, $2)`,
      [userId, "$argon2id$duplicate"],
    ).catch(pgError);
    expect(duplicate.code).toBe("23505");

    await q(`DELETE FROM users WHERE id = $1`, [userId]);
    const gone = await q(
      `SELECT count(*)::text AS count FROM password_credentials WHERE user_id = $1`,
      [userId],
    );
    expect(gone[0].count).toBe("0");
  });
});

describe("oauth_accounts", () => {
  it("rejects an unsupported provider via CHECK (23514)", async () => {
    const userId = await createUser(`oauth-${runId}@example.com`, "OAuth User");
    const error = await q(
      `INSERT INTO oauth_accounts (user_id, provider, provider_user_id, email_at_link) VALUES ($1, 'facebook', 'fb-1', $2)`,
      [userId, `oauth-${runId}@example.com`],
    ).catch(pgError);
    expect(error.code).toBe("23514");
  });

  it("enforces (provider, provider_user_id) uniqueness (23505) and restricts user delete (23503)", async () => {
    const userId = await createUser(`oauth2-${runId}@example.com`, "OAuth 2");
    await q(
      `INSERT INTO oauth_accounts (user_id, provider, provider_user_id, email_at_link) VALUES ($1, 'google', $2, $3)`,
      [userId, `sub-${runId}`, `oauth2-${runId}@example.com`],
    );

    const duplicate = await q(
      `INSERT INTO oauth_accounts (user_id, provider, provider_user_id, email_at_link) VALUES ($1, 'google', $2, $3)`,
      [userId, `sub-${runId}`, `oauth2-${runId}@example.com`],
    ).catch(pgError);
    expect(duplicate.code).toBe("23505");

    // ON DELETE RESTRICT → PostgreSQL raises restrict_violation (23001).
    const restrict = await q(`DELETE FROM users WHERE id = $1`, [userId]).catch(
      pgError,
    );
    expect(restrict.code).toBe("23001");

    await q(`DELETE FROM oauth_accounts WHERE user_id = $1`, [userId]);
  });
});

describe("auth_sessions", () => {
  it("stores hashed tokens with unique constraint and cascades on user delete", async () => {
    const userId = await createUser(
      `sess-${runId}@example.com`,
      "Session User",
    );
    const tokenHash = Buffer.from(`token-${runId}`);
    await q(
      `INSERT INTO auth_sessions (user_id, token_hash, last_seen_at, idle_expires_at, absolute_expires_at, csrf_secret_hash)
       VALUES ($1, $2, now(), now() + interval '1 hour', now() + interval '24 hours', $3)`,
      [userId, tokenHash, Buffer.from(`csrf-${runId}`)],
    );

    const duplicate = await q(
      `INSERT INTO auth_sessions (user_id, token_hash, last_seen_at, idle_expires_at, absolute_expires_at, csrf_secret_hash)
       VALUES ($1, $2, now(), now() + interval '1 hour', now() + interval '24 hours', $3)`,
      [userId, tokenHash, Buffer.from("csrf2")],
    ).catch(pgError);
    expect(duplicate.code).toBe("23505");

    await q(`DELETE FROM users WHERE id = $1`, [userId]);
    const gone = await q(
      `SELECT count(*)::text AS count FROM auth_sessions WHERE user_id = $1`,
      [userId],
    );
    expect(gone[0].count).toBe("0");
  });

  it("has the required indexes in the database", async () => {
    const indexes = await q<{ indexdef: string }>(
      `SELECT indexdef FROM pg_indexes WHERE tablename = 'auth_sessions'`,
    );
    const defs = indexes.map((row) => row.indexdef).join("\n");
    expect(defs).toContain("token_hash");
    expect(defs).toContain("revoked_at IS NULL");
    expect(defs).toContain("absolute_expires_at");
  });
});

describe("email_verification_otps", () => {
  it("allows exactly one active OTP per user (partial unique index)", async () => {
    const userId = await createUser(`otp-${runId}@example.com`, "OTP User");
    await q(
      `INSERT INTO email_verification_otps (user_id, code_hmac, expires_at) VALUES ($1, $2, now() + interval '10 minutes')`,
      [userId, Buffer.from(`otp-1-${runId}`)],
    );

    const duplicate = await q(
      `INSERT INTO email_verification_otps (user_id, code_hmac, expires_at) VALUES ($1, $2, now() + interval '10 minutes')`,
      [userId, Buffer.from(`otp-2-${runId}`)],
    ).catch(pgError);
    expect(duplicate.code).toBe("23505");
  });

  it("allows a new active OTP after the previous one is consumed", async () => {
    const userId = await createUser(`otp2-${runId}@example.com`, "OTP User 2");
    await q(
      `INSERT INTO email_verification_otps (user_id, code_hmac, expires_at) VALUES ($1, $2, now() + interval '10 minutes')`,
      [userId, Buffer.from(`first-${runId}`)],
    );
    await q(
      `UPDATE email_verification_otps SET consumed_at = now() WHERE user_id = $1`,
      [userId],
    );
    const second = await q<{ id: string }>(
      `INSERT INTO email_verification_otps (user_id, code_hmac, expires_at) VALUES ($1, $2, now() + interval '10 minutes') RETURNING id`,
      [userId, Buffer.from(`second-${runId}`)],
    );
    expect(second[0].id).toBeTruthy();
  });
});

describe("password_reset_tokens", () => {
  it("enforces unique token_hash and provides the user/date index", async () => {
    const userId = await createUser(`reset-${runId}@example.com`, "Reset User");
    await q(
      `INSERT INTO password_reset_tokens (user_id, token_hash, expires_at, requested_ip) VALUES ($1, $2, now() + interval '30 minutes', $3)`,
      [userId, Buffer.from(`reset-${runId}`), "127.0.0.1"],
    );
    const duplicate = await q(
      `INSERT INTO password_reset_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, now() + interval '30 minutes')`,
      [userId, Buffer.from(`reset-${runId}`)],
    ).catch(pgError);
    expect(duplicate.code).toBe("23505");

    const indexes = await q<{ indexdef: string }>(
      `SELECT indexdef FROM pg_indexes WHERE tablename = 'password_reset_tokens'`,
    );
    expect(indexes.map((row) => row.indexdef).join("\n")).toContain(
      "created_at",
    );
  });
});

describe("oauth_flow_states", () => {
  it("enforces unique state_hash (23505)", async () => {
    await q(
      `INSERT INTO oauth_flow_states (state_hash, nonce_hash, code_verifier_enc, expires_at) VALUES ($1, $2, $3, now() + interval '10 minutes')`,
      [
        Buffer.from(`state-${runId}`),
        Buffer.from(`nonce-${runId}`),
        Buffer.from("encrypted-verifier"),
      ],
    );
    const duplicate = await q(
      `INSERT INTO oauth_flow_states (state_hash, nonce_hash, code_verifier_enc, expires_at) VALUES ($1, $2, $3, now() + interval '10 minutes')`,
      [
        Buffer.from(`state-${runId}`),
        Buffer.from(`nonce-${runId}`),
        Buffer.from("encrypted-verifier"),
      ],
    ).catch(pgError);
    expect(duplicate.code).toBe("23505");
  });
});

describe("user_totp_credentials and user_recovery_codes", () => {
  it("keeps one TOTP credential per user (user_id primary key, 23505)", async () => {
    const userId = await createUser(`totp-${runId}@example.com`, "TOTP User");
    await q(
      `INSERT INTO user_totp_credentials (user_id, secret_enc) VALUES ($1, $2)`,
      [userId, Buffer.from("encrypted-secret")],
    );
    const duplicate = await q(
      `INSERT INTO user_totp_credentials (user_id, secret_enc) VALUES ($1, $2)`,
      [userId, Buffer.from("again")],
    ).catch(pgError);
    expect(duplicate.code).toBe("23505");
  });

  it("enforces (user_id, code_hash) uniqueness (23505)", async () => {
    const userId = await createUser(
      `rec-${runId}@example.com`,
      "Recovery User",
    );
    await q(
      `INSERT INTO user_recovery_codes (user_id, code_hash) VALUES ($1, $2)`,
      [userId, Buffer.from(`code-1-${runId}`)],
    );
    const duplicate = await q(
      `INSERT INTO user_recovery_codes (user_id, code_hash) VALUES ($1, $2)`,
      [userId, Buffer.from(`code-1-${runId}`)],
    ).catch(pgError);
    expect(duplicate.code).toBe("23505");
  });
});

describe("migration and mapping coverage", () => {
  it("has all nine auth tables, correct column types and no RLS on them", async () => {
    const columns = await q<{
      table_name: string;
      column_name: string;
      data_type: string;
      is_nullable: string;
    }>(
      `SELECT table_name, column_name, data_type, is_nullable FROM information_schema.columns
       WHERE table_schema = 'public'
         AND table_name IN ('users', 'password_credentials', 'oauth_accounts', 'auth_sessions',
           'email_verification_otps', 'password_reset_tokens', 'oauth_flow_states',
           'user_totp_credentials', 'user_recovery_codes')`,
    );
    const key = (table: string, column: string): string => `${table}.${column}`;
    const byKey = new Map(
      columns.map((row) => [key(row.table_name, row.column_name), row]),
    );
    expect(byKey.get(key("users", "email"))?.data_type).toBe("text");
    expect(byKey.get(key("users", "email"))?.is_nullable).toBe("NO");
    expect(
      byKey.get(key("password_credentials", "password_hash"))?.data_type,
    ).toBe("text");
    expect(byKey.get(key("auth_sessions", "token_hash"))?.data_type).toBe(
      "bytea",
    );
    expect(byKey.get(key("auth_sessions", "ip"))?.data_type).toBe("inet");
    expect(
      byKey.get(key("email_verification_otps", "attempts"))?.data_type,
    ).toBe("smallint");
    expect(columns.length).toBeGreaterThanOrEqual(40);

    const rls = await q<{ relname: string; relrowsecurity: boolean }>(
      `SELECT c.relname, c.relrowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relkind = 'r'
         AND c.relname IN ('users', 'password_credentials', 'oauth_accounts', 'auth_sessions',
           'email_verification_otps', 'password_reset_tokens', 'oauth_flow_states',
           'user_totp_credentials', 'user_recovery_codes')`,
    );
    expect(rls.length).toBe(9);
    for (const row of rls) {
      expect(
        row.relrowsecurity,
        `${row.relname} must not have RLS (global table)`,
      ).toBe(false);
    }
  });

  it("updated_at trigger maintains the timestamp", async () => {
    const userId = await createUser(
      `trig-${runId}@example.com`,
      "Trigger User",
    );
    const before = await q<{ updated_at: string }>(
      `SELECT updated_at FROM users WHERE id = $1`,
      [userId],
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    await q(`UPDATE users SET name = 'Trigger User Updated' WHERE id = $1`, [
      userId,
    ]);
    const after = await q<{ updated_at: string }>(
      `SELECT updated_at FROM users WHERE id = $1`,
      [userId],
    );
    expect(new Date(after[0].updated_at).getTime()).toBeGreaterThan(
      new Date(before[0].updated_at).getTime(),
    );
  });
});
