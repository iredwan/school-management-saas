import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { Test } from "@nestjs/testing";
import { ScheduleModule } from "@nestjs/schedule";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  PRISMA_CLIENT_OPTIONS,
  PrismaService,
  buildPrismaClientOptions,
} from "../database/prisma.service.js";
import { PurgeService } from "./purge.service.js";

// P2-13 integration: app.purge_expired() + advisory lock through the runtime
// role sms_app, against real PostgreSQL with forced RLS. Needs DATABASE_URL
// (sms_owner fixtures) and SMS_APP_DATABASE_URL (sms_app) on the same migrated
// throwaway database.

const here = import.meta.dirname ?? new URL(".", import.meta.url).pathname;
const envPath = `${here}/../../../.env`;
if (existsSync(envPath)) process.loadEnvFile(envPath);

const ownerUrl = process.env.DATABASE_URL;
const appUrl = process.env.SMS_APP_DATABASE_URL;
if (!ownerUrl || !appUrl) {
  throw new Error(
    "DATABASE_URL (sms_owner) and SMS_APP_DATABASE_URL (sms_app) must be set for the purge integration tests",
  );
}

const ownerPool = new pg.Pool({ connectionString: ownerUrl });
const runId = randomUUID().slice(0, 8);

async function ownerRun(
  ctx: { schoolId?: string; userId?: string; platformMode?: boolean },
  text: string,
  values: unknown[] = [],
): Promise<pg.QueryResult> {
  const client = await ownerPool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `SELECT set_config('app.current_school_id', $1, true),
              set_config('app.current_user_id', $2, true),
              set_config('app.platform_mode', $3, true)`,
      [ctx.schoolId ?? "", ctx.userId ?? "", ctx.platformMode ? "on" : "off"],
    );
    const result = await client.query(text, values);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

const fx = {
  user: "",
  schoolA: "",
  schoolB: "",
  ids: {
    sessionOld: "",
    sessionFresh: "",
    otpOld: "",
    otpFresh: "",
    resetOld: "",
    resetFresh: "",
    oauthOld: "",
    oauthFresh: "",
  },
};

let service: PrismaService;
let purge: PurgeService;
let closeApp: () => Promise<void>;

beforeAll(async () => {
  const user = await ownerRun(
    {},
    `INSERT INTO users (email, name) VALUES ($1, 'P213 User') RETURNING id`,
    [`p213-${runId}@example.com`],
  );
  fx.user = user.rows[0].id as string;
  fx.schoolA = randomUUID();
  fx.schoolB = randomUUID();
  for (const [schoolId, label] of [
    [fx.schoolA, "a"],
    [fx.schoolB, "b"],
  ] as const) {
    await ownerRun(
      { schoolId, userId: fx.user },
      `INSERT INTO schools (id, name, slug, created_by) VALUES ($1, $2, $3, $4)`,
      [schoolId, `P213 School ${label}`, `p213-${label}-${runId}`, fx.user],
    );
  }

  // auth_sessions: one expired 8 days ago (purge), one fresh (keep)
  const sessionOld = await ownerRun(
    {},
    `INSERT INTO auth_sessions (user_id, token_hash, last_seen_at, idle_expires_at,
       absolute_expires_at, csrf_secret_hash)
     VALUES ($1, $2, now() - interval '9 days', now() - interval '9 days',
       now() - interval '8 days', $3) RETURNING id`,
    [fx.user, Buffer.from(`p213-sess-old-${runId}`), Buffer.from("csrf")],
  );
  fx.ids.sessionOld = sessionOld.rows[0].id as string;
  const sessionFresh = await ownerRun(
    {},
    `INSERT INTO auth_sessions (user_id, token_hash, last_seen_at, idle_expires_at,
       absolute_expires_at, csrf_secret_hash)
     VALUES ($1, $2, now(), now() + interval '1 hour',
       now() + interval '1 day', $3) RETURNING id`,
    [fx.user, Buffer.from(`p213-sess-new-${runId}`), Buffer.from("csrf")],
  );
  fx.ids.sessionFresh = sessionFresh.rows[0].id as string;

  // email_verification_otps: expired/consumed (purge) + active (keep)
  const otpOld = await ownerRun(
    {},
    `INSERT INTO email_verification_otps (user_id, code_hmac, expires_at,
       consumed_at, invalidated_at)
     VALUES ($1, $2, now() - interval '8 days', now() - interval '9 days',
       now() - interval '9 days') RETURNING id`,
    [fx.user, Buffer.from(`p213-otp-old-${runId}`)],
  );
  fx.ids.otpOld = otpOld.rows[0].id as string;
  const otpFresh = await ownerRun(
    {},
    `INSERT INTO email_verification_otps (user_id, code_hmac, expires_at)
     VALUES ($1, $2, now() + interval '10 minutes') RETURNING id`,
    [fx.user, Buffer.from(`p213-otp-new-${runId}`)],
  );
  fx.ids.otpFresh = otpFresh.rows[0].id as string;

  // password_reset_tokens: expired (purge) + active (keep)
  const resetOld = await ownerRun(
    {},
    `INSERT INTO password_reset_tokens (user_id, token_hash, expires_at)
     VALUES ($1, $2, now() - interval '8 days') RETURNING id`,
    [fx.user, Buffer.from(`p213-reset-old-${runId}`)],
  );
  fx.ids.resetOld = resetOld.rows[0].id as string;
  const resetFresh = await ownerRun(
    {},
    `INSERT INTO password_reset_tokens (user_id, token_hash, expires_at)
     VALUES ($1, $2, now() + interval '30 minutes') RETURNING id`,
    [fx.user, Buffer.from(`p213-reset-new-${runId}`)],
  );
  fx.ids.resetFresh = resetFresh.rows[0].id as string;

  // oauth_flow_states: expired (purge) + active (keep)
  const oauthOld = await ownerRun(
    {},
    `INSERT INTO oauth_flow_states (state_hash, nonce_hash, code_verifier_enc, expires_at)
     VALUES ($1, $2, $3, now() - interval '8 days') RETURNING id`,
    [
      Buffer.from(`p213-state-old-${runId}`),
      Buffer.from("nonce"),
      Buffer.from("verifier"),
    ],
  );
  fx.ids.oauthOld = oauthOld.rows[0].id as string;
  const oauthFresh = await ownerRun(
    {},
    `INSERT INTO oauth_flow_states (state_hash, nonce_hash, code_verifier_enc, expires_at)
     VALUES ($1, $2, $3, now() + interval '5 minutes') RETURNING id`,
    [
      Buffer.from(`p213-state-new-${runId}`),
      Buffer.from("nonce"),
      Buffer.from("verifier"),
    ],
  );
  fx.ids.oauthFresh = oauthFresh.rows[0].id as string;

  // idempotency_keys across two tenants: expired A, expired B, active A.
  for (const [schoolId, key, offset] of [
    [fx.schoolA, `p213-exp-a-${runId}`, "-1 hour"],
    [fx.schoolB, `p213-exp-b-${runId}`, "-1 hour"],
    [fx.schoolA, `p213-active-a-${runId}`, "24 hours"],
  ] as const) {
    await ownerRun(
      { schoolId, userId: fx.user },
      `INSERT INTO idempotency_keys (school_id, user_id, endpoint, key, request_hash, expires_at)
       VALUES ($1, $2, 'POST P213.probe', $3, $4, now() + $5::interval)`,
      [schoolId, fx.user, key, Buffer.from(`p213-hash-${key}`), offset],
    );
  }

  const moduleRef = await Test.createTestingModule({
    imports: [ScheduleModule.forRoot()],
    providers: [
      {
        provide: PRISMA_CLIENT_OPTIONS,
        useValue: buildPrismaClientOptions({ DATABASE_URL: appUrl }),
      },
      PrismaService,
      PurgeService,
    ],
  }).compile();
  service = moduleRef.get(PrismaService);
  purge = moduleRef.get(PurgeService);
  const app = moduleRef.createNestApplication();
  await app.init();
  closeApp = () => app.close();
});

afterAll(async () => {
  await closeApp();
  await service.$disconnect();
  await ownerPool.end();
});

async function exists(table: string, id: string): Promise<boolean> {
  const result = await ownerRun(
    { platformMode: true },
    `SELECT count(*)::int AS n FROM ${table} WHERE id = $1`,
    [id],
  );
  return (result.rows[0].n as number) > 0;
}

describe("P2-13: purge_expired housekeeping (sms_app, forced RLS)", () => {
  it("removes expired rows and keeps active ones (auth tables + idempotency keys)", async () => {
    const result = await purge.runOnce();
    expect(result.ran).toBe(true);
    expect(result.deleted).toBeGreaterThanOrEqual(6);

    // expired auth rows are gone
    expect(await exists("auth_sessions", fx.ids.sessionOld)).toBe(false);
    expect(await exists("email_verification_otps", fx.ids.otpOld)).toBe(false);
    expect(await exists("password_reset_tokens", fx.ids.resetOld)).toBe(false);
    expect(await exists("oauth_flow_states", fx.ids.oauthOld)).toBe(false);
    // active auth rows are kept
    expect(await exists("auth_sessions", fx.ids.sessionFresh)).toBe(true);
    expect(await exists("email_verification_otps", fx.ids.otpFresh)).toBe(true);
    expect(await exists("password_reset_tokens", fx.ids.resetFresh)).toBe(true);
    expect(await exists("oauth_flow_states", fx.ids.oauthFresh)).toBe(true);

    // idempotency keys: expired rows of BOTH tenants are gone, active row kept
    const keys = await ownerRun(
      { platformMode: true },
      `SELECT school_id, key, expires_at > now() AS active
       FROM idempotency_keys WHERE key LIKE $1 ORDER BY key`,
      [`p213-%${runId}`],
    );
    expect(keys.rows.map((row) => row.key)).toEqual([`p213-active-a-${runId}`]);
    expect(keys.rows[0].active).toBe(true);
    expect(keys.rows[0].school_id).toBe(fx.schoolA);

    // tenant isolation stays intact: school A sees only its own remaining row
    const visibleA = await service
      .forTenant({ schoolId: fx.schoolA, userId: fx.user })
      .idempotencyKey.findMany();
    expect(visibleA.map((row) => row.key)).toEqual([`p213-active-a-${runId}`]);
    const visibleB = await service
      .forTenant({ schoolId: fx.schoolB, userId: fx.user })
      .idempotencyKey.findMany();
    expect(visibleB).toEqual([]);
  });

  it("does nothing while another run holds the advisory lock", async () => {
    const holder = await ownerPool.connect();
    try {
      await holder.query("BEGIN");
      const lock = await holder.query(
        `SELECT pg_try_advisory_xact_lock(hashtext('app.purge_expired')) AS locked`,
      );
      expect(lock.rows[0].locked).toBe(true);

      const blocked = await purge.runOnce();
      expect(blocked).toEqual({ ran: false, deleted: 0 });
    } finally {
      await holder.query("ROLLBACK").catch(() => undefined);
      holder.release();
    }

    // Lock released -> the next run proceeds (nothing expired left -> 0 rows).
    const after = await purge.runOnce();
    expect(after.ran).toBe(true);
    expect(after.deleted).toBe(0);
  });
});
