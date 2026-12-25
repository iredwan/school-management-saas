import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { Test } from "@nestjs/testing";
import pg from "pg";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type {
  AuthMe,
  CsrfToken,
  ErrorEnvelope,
  SuccessEnvelope,
} from "@sms/contracts";
import { AppModule } from "../../app.module.js";
import { configureApp } from "../../bootstrap/configure-app.js";
import { APP_CONFIG } from "../../config/env.schema.js";
import { TEST_ENV, testConfig } from "../../config/test-config.js";
import { requestIdMiddleware } from "../../common/http/request-id.js";
import {
  PRISMA_CLIENT_OPTIONS,
  buildPrismaClientOptions,
} from "../../database/prisma.service.js";
import { MAIL_TRANSPORT } from "../mail/mail.service.js";

// P3-08 integration: /auth/verify-email + /auth/resend-verification through
// the full AppModule pipeline (capture mail transport, real PostgreSQL).

const here = import.meta.dirname ?? new URL(".", import.meta.url).pathname;
const envPath = `${here}/../../../../.env`;
if (existsSync(envPath)) process.loadEnvFile(envPath);

const ownerUrl = process.env.DATABASE_URL;
const appUrl = process.env.SMS_APP_DATABASE_URL;
if (!ownerUrl || !appUrl) {
  throw new Error(
    "DATABASE_URL (sms_owner) and SMS_APP_DATABASE_URL (sms_app) must be set for the verify integration tests",
  );
}
const OWNER_URL: string = ownerUrl;
const APP_URL: string = appUrl;

const ownerPool = new pg.Pool({ connectionString: OWNER_URL });
const runId = randomUUID().slice(0, 8);

interface SentMail {
  to: string;
  subject: string;
  text: string;
}
const sent: SentMail[] = [];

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

const config = testConfig({
  DATABASE_URL: APP_URL,
  LOG_LEVEL: "silent",
  TRUST_PROXY: "1",
});

let app: Awaited<ReturnType<typeof buildApp>>["app"];
let close: () => Promise<void>;
let csrfCookie = "";
let csrfValue = "";
let ipCounter = 0;

function nextIp(): string {
  ipCounter += 1;
  return `10.14.${Math.floor(ipCounter / 200)}.${(ipCounter % 200) + 1}`;
}

async function buildApp(): Promise<{
  app: import("@nestjs/common").INestApplication;
  close: () => Promise<void>;
}> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(APP_CONFIG)
    .useValue(config)
    .overrideProvider(PRISMA_CLIENT_OPTIONS)
    .useValue(buildPrismaClientOptions({ DATABASE_URL: APP_URL }))
    .overrideProvider(MAIL_TRANSPORT)
    .useValue({
      sendMail: (message: SentMail): Promise<{ messageId: string }> => {
        sent.push(message);
        return Promise.resolve({ messageId: `test-${sent.length}` });
      },
    })
    .compile();
  const nestApp = moduleRef.createNestApplication();
  nestApp.use(requestIdMiddleware);
  configureApp(nestApp, config);
  await nestApp.init();
  return { app: nestApp, close: () => nestApp.close() };
}

function withCsrf(req: request.Test) {
  return req
    .set("Cookie", `sms_csrf=${csrfCookie}`)
    .set("X-CSRF-Token", csrfValue)
    .set("X-Forwarded-For", nextIp());
}

function extractCode(mail: SentMail | undefined): string {
  const match = /\b(\d{6})\b/.exec(mail?.text ?? "");
  if (match?.[1] === undefined) throw new Error("no OTP code in mail");
  return match[1];
}

async function registerUser(
  label: string,
  schoolName: string,
): Promise<{ email: string; userId: string; schoolId: string; code: string }> {
  sent.length = 0;
  const email = `p308-${label}-${runId}@example.test`;
  const res = await withCsrf(
    request(app.getHttpServer()).post("/api/v1/auth/register"),
  ).send({
    name: "P308 User",
    email,
    password: ["verify", "flow", "passphrase"].join("-"),
    schoolName,
  });
  expect(res.status).toBe(201);
  const user = await ownerRun({}, `SELECT id FROM users WHERE email = $1`, [
    email,
  ]);
  const userId = user.rows[0].id as string;
  const school = await ownerRun(
    { platformMode: true },
    `SELECT id FROM schools WHERE created_by = $1`,
    [userId],
  );
  return {
    email,
    userId,
    schoolId: school.rows[0].id as string,
    code: extractCode(sent[0]),
  };
}

beforeAll(async () => {
  for (const [key, value] of Object.entries(TEST_ENV)) {
    process.env[key] = value;
  }
  const built = await buildApp();
  app = built.app;
  close = built.close;
  const csrfRes = await request(app.getHttpServer()).get("/api/v1/auth/csrf");
  csrfValue = (csrfRes.body as { data: CsrfToken }).data.csrfToken;
  csrfCookie = csrfValue;
});

afterAll(async () => {
  await close();
  await ownerPool.end();
});

beforeEach(() => {
  sent.length = 0;
});

describe("P3-08: POST /auth/verify-email", () => {
  it("rejects a wrong code with OTP_INVALID and attempts left", async () => {
    const fx = await registerUser("wrong", "P308 Wrong School");
    const bad = fx.code === "000000" ? "111111" : "000000";
    const res = await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/verify-email"),
    ).send({ email: fx.email, code: bad });
    expect(res.status).toBe(422);
    const body = res.body as ErrorEnvelope;
    expect(body.error.code).toBe("OTP_INVALID");
    expect(body.error.message).toContain("4 attempts left");
  });

  it("verifies the OTP, marks email verified, auto-creates a session and returns AuthMe", async () => {
    const fx = await registerUser("ok", "P308 Ok School");
    const res = await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/verify-email"),
    ).send({ email: fx.email, code: fx.code });
    expect(res.status).toBe(200);
    const body = res.body as SuccessEnvelope<AuthMe>;
    expect(body.data.user.email).toBe(fx.email);
    expect(body.data.user.emailVerified).toBe(true);
    expect(body.data.activeSchoolId).toBe(fx.schoolId);
    expect(body.data.memberships).toEqual([
      {
        schoolId: fx.schoolId,
        schoolName: "P308 Ok School",
        role: "school_admin",
        status: "active",
      },
    ]);
    expect(body.data.permissions).toContain("users.manage");

    const setCookie = (res.headers["set-cookie"] as unknown as string[]) ?? [];
    const sidCookie = setCookie.find((c) => c.startsWith("sms_sid="));
    expect(sidCookie).toBeDefined();
    expect(sidCookie?.toLowerCase()).toContain("httponly");
    expect(sidCookie).toContain("SameSite=Lax");

    const userRow = await ownerRun(
      {},
      `SELECT email_verified_at FROM users WHERE id = $1`,
      [fx.userId],
    );
    expect(userRow.rows[0].email_verified_at).not.toBeNull();
    const sessionRow = await ownerRun(
      { platformMode: true },
      `SELECT active_school_id, revoked_at FROM auth_sessions WHERE user_id = $1`,
      [fx.userId],
    );
    expect(sessionRow.rowCount).toBe(1);
    expect(sessionRow.rows[0].active_school_id).toBe(fx.schoolId);
    expect(sessionRow.rows[0].revoked_at).toBeNull();

    // Single-use: replaying the same code fails.
    const again = await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/verify-email"),
    ).send({ email: fx.email, code: fx.code });
    expect(again.status).toBe(422);
    expect((again.body as ErrorEnvelope).error.code).toBe("OTP_INVALID");
  });

  it("rejects an expired OTP", async () => {
    const fx = await registerUser("expired", "P308 Expired School");
    await ownerRun(
      {},
      `UPDATE email_verification_otps SET expires_at = now() - interval '1 second'
       WHERE user_id = $1`,
      [fx.userId],
    );
    const res = await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/verify-email"),
    ).send({ email: fx.email, code: fx.code });
    expect(res.status).toBe(422);
    expect((res.body as ErrorEnvelope).error.code).toBe("OTP_EXPIRED");
  });

  it("locks after 5 wrong attempts (correct code refused until resend)", async () => {
    const fx = await registerUser("locked", "P308 Locked School");
    const bad = fx.code === "000000" ? "111111" : "000000";
    for (let i = 0; i < 5; i += 1) {
      const res = await withCsrf(
        request(app.getHttpServer()).post("/api/v1/auth/verify-email"),
      ).send({ email: fx.email, code: bad });
      expect(res.status).toBe(422);
      expect((res.body as ErrorEnvelope).error.code).toBe("OTP_INVALID");
    }
    const locked = await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/verify-email"),
    ).send({ email: fx.email, code: fx.code });
    expect(locked.status).toBe(422);
    expect((locked.body as ErrorEnvelope).error.message).toContain(
      "Too many attempts",
    );
    const userRow = await ownerRun(
      {},
      `SELECT email_verified_at FROM users WHERE id = $1`,
      [fx.userId],
    );
    expect(userRow.rows[0].email_verified_at).toBeNull();
  });

  it("returns OTP_INVALID for an unknown email without revealing existence", async () => {
    const res = await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/verify-email"),
    ).send({
      email: `p308-unknown-${runId}@example.test`,
      code: "123456",
    });
    expect(res.status).toBe(422);
    expect((res.body as ErrorEnvelope).error.code).toBe("OTP_INVALID");
  });

  it("answers identically for unknown and already-verified accounts", async () => {
    const fx = await registerUser("enum-verified", "P308 Enum School");
    const verify = await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/verify-email"),
    ).send({ email: fx.email, code: fx.code });
    expect(verify.status).toBe(200);

    const verifiedAgain = await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/verify-email"),
    ).send({ email: fx.email, code: "123456" });
    const unknown = await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/verify-email"),
    ).send({
      email: `p308-no-such-${runId}@example.test`,
      code: "123456",
    });
    expect(verifiedAgain.status).toBe(unknown.status);
    expect((verifiedAgain.body as ErrorEnvelope).error).toEqual(
      (unknown.body as ErrorEnvelope).error,
    );
  });
});

describe("P3-08: POST /auth/resend-verification", () => {
  it("enforces the cooldown, then issues a fresh OTP invalidating the old code", async () => {
    const fx = await registerUser("resend", "P308 Resend School");
    sent.length = 0;

    const blocked = await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/resend-verification"),
    ).send({ email: fx.email });
    expect(blocked.status).toBe(429);
    expect((blocked.body as ErrorEnvelope).error.code).toBe("RATE_LIMITED");
    expect(sent).toHaveLength(0);

    // Simulate the cooldown having elapsed.
    await ownerRun(
      {},
      `UPDATE email_verification_otps SET sent_at = now() - interval '61 seconds'
       WHERE user_id = $1`,
      [fx.userId],
    );
    const resent = await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/resend-verification"),
    ).send({ email: fx.email });
    expect(resent.status).toBe(200);
    expect((resent.body as SuccessEnvelope<{ status: string }>).data).toEqual({
      status: "sent",
    });
    expect(sent).toHaveLength(1);
    const freshCode = extractCode(sent[0]);

    const activeCount = await ownerRun(
      {},
      `SELECT count(*)::int AS n FROM email_verification_otps
       WHERE user_id = $1 AND consumed_at IS NULL AND invalidated_at IS NULL`,
      [fx.userId],
    );
    expect(activeCount.rows[0].n).toBe(1);

    if (freshCode !== fx.code) {
      const old = await withCsrf(
        request(app.getHttpServer()).post("/api/v1/auth/verify-email"),
      ).send({ email: fx.email, code: fx.code });
      expect(old.status).toBe(422);
      expect((old.body as ErrorEnvelope).error.code).toBe("OTP_INVALID");
    }
    const ok = await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/verify-email"),
    ).send({ email: fx.email, code: freshCode });
    expect(ok.status).toBe(200);
  });

  it("is generic (200, no email) for unknown and already-verified emails", async () => {
    const unknown = await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/resend-verification"),
    ).send({ email: `p308-nobody-${runId}@example.test` });
    expect(unknown.status).toBe(200);
    expect(sent).toHaveLength(0);

    const fx = await registerUser("verified", "P308 Verified School");
    await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/verify-email"),
    ).send({ email: fx.email, code: fx.code });
    sent.length = 0;
    const verified = await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/resend-verification"),
    ).send({ email: fx.email });
    expect(verified.status).toBe(200);
    expect(sent).toHaveLength(0);
  });
});
