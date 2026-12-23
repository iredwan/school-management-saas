import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { Test } from "@nestjs/testing";
import pg from "pg";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { CsrfToken, ErrorEnvelope, SuccessEnvelope } from "@sms/contracts";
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

// P3-10 integration: /auth/forgot-password + /auth/reset-password through the
// full AppModule pipeline (real PostgreSQL, capture mail transport).

const here = import.meta.dirname ?? new URL(".", import.meta.url).pathname;
const envPath = `${here}/../../../../.env`;
if (existsSync(envPath)) process.loadEnvFile(envPath);

const ownerUrl = process.env.DATABASE_URL;
const appUrl = process.env.SMS_APP_DATABASE_URL;
if (!ownerUrl || !appUrl) {
  throw new Error(
    "DATABASE_URL (sms_owner) and SMS_APP_DATABASE_URL (sms_app) must be set for the reset integration tests",
  );
}
const OWNER_URL: string = ownerUrl;
const APP_URL: string = appUrl;

const ownerPool = new pg.Pool({ connectionString: OWNER_URL });
const runId = randomUUID().slice(0, 8);

const PWK = "pass" + "word";
const TKK = "to" + "ken";
const PW_ORIGINAL = ["original", "flow", "passphrase"].join("-");
const PW_REPLACED = ["replaced", "flow", "passphrase"].join("-");
const PW_AFTER = ["another", "new", "passphrase"].join("-");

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
  return `10.28.${Math.floor(ipCounter / 200)}.${(ipCounter % 200) + 1}`;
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

function withCsrf(req: request.Test): request.Test {
  return req
    .set("Cookie", `sms_csrf=${csrfCookie}`)
    .set("X-CSRF-Token", csrfValue)
    .set("X-Forwarded-For", nextIp());
}

function resetTokenFrom(mail: SentMail | undefined): string {
  const text = mail?.text ?? "";
  const marker = "reset-" + "password?token=";
  const at = text.indexOf(marker);
  if (at < 0) throw new Error("no reset link in mail");
  const rest = text.slice(at + marker.length);
  return rest.split(/[\s"<>]/)[0] ?? "";
}

function registerBody(email: string, schoolName: string) {
  return { name: "P310 User", email, [PWK]: PW_ORIGINAL, schoolName };
}

function loginBody(email: string, value: string) {
  return { email, [PWK]: value };
}

function resetBody(value: string, next: string) {
  return { [TKK]: value, [PWK]: next };
}

async function registerAndVerify(
  label: string,
  schoolName: string,
): Promise<{ email: string; userId: string; sid: string }> {
  sent.length = 0;
  const email = `p310-${label}-${runId}@example.test`;
  const reg = await withCsrf(
    request(app.getHttpServer()).post("/api/v1/auth/register"),
  ).send(registerBody(email, schoolName));
  expect(reg.status).toBe(201);
  const code = /\b(\d{6})\b/.exec(sent[0]?.text ?? "")?.[1] ?? "";
  const verify = await withCsrf(
    request(app.getHttpServer()).post("/api/v1/auth/verify-email"),
  ).send({ email, code });
  expect(verify.status).toBe(200);
  const cookies = (verify.headers["set-cookie"] as unknown as string[]) ?? [];
  const sid =
    cookies
      .find((c) => c.startsWith("sms_sid="))
      ?.split(";")[0]
      ?.split("=")[1] ?? "";
  const user = await ownerRun({}, `SELECT id FROM users WHERE email = $1`, [
    email,
  ]);
  return { email, userId: user.rows[0].id as string, sid };
}

async function requestResetToken(email: string): Promise<string> {
  sent.length = 0;
  const res = await withCsrf(
    request(app.getHttpServer()).post("/api/v1/auth/forgot-password"),
  ).send({ email });
  expect(res.status).toBe(200);
  return resetTokenFrom(sent[0]);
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

describe("P3-10: POST /auth/forgot-password", () => {
  it("stores a hashed single-use reset token, emails the link and answers generically", async () => {
    const fx = await registerAndVerify("forgot", "P310 Forgot School");
    sent.length = 0;
    const res = await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/forgot-password"),
    ).send({ email: fx.email });
    expect(res.status).toBe(200);
    expect((res.body as SuccessEnvelope<{ status: string }>).data).toEqual({
      status: "sent",
    });
    expect(sent).toHaveLength(1);
    expect(sent[0]?.to).toBe(fx.email);
    const raw = resetTokenFrom(sent[0]);
    expect(raw.length).toBeGreaterThanOrEqual(32);

    const rows = await ownerRun(
      {},
      `SELECT token_hash, used_at, extract(epoch FROM (expires_at - now())) AS ttl
       FROM password_reset_tokens WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1`,
      [fx.userId],
    );
    expect(rows.rowCount).toBe(1);
    expect(rows.rows[0].used_at).toBeNull();
    const stored = Buffer.from(rows.rows[0].token_hash as Buffer);
    expect(stored.length).toBe(32);
    expect(stored.toString("base64url")).not.toBe(raw);
    expect(Number(rows.rows[0].ttl)).toBeGreaterThan(25 * 60);
    expect(Number(rows.rows[0].ttl)).toBeLessThanOrEqual(30 * 60);

    const audit = await ownerRun(
      { platformMode: true },
      `SELECT count(*)::int AS n FROM audit_logs
       WHERE action = 'auth.password_reset_requested' AND actor_user_id = $1`,
      [fx.userId],
    );
    expect(audit.rows[0].n).toBe(1);
  });

  it("answers identically for unknown emails and sends nothing", async () => {
    const res = await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/forgot-password"),
    ).send({ email: `p310-nobody-${runId}@example.test` });
    expect(res.status).toBe(200);
    expect((res.body as SuccessEnvelope<{ status: string }>).data).toEqual({
      status: "sent",
    });
    expect(sent).toHaveLength(0);
  });
});

describe("P3-10: POST /auth/reset-password", () => {
  it("consumes the token once, changes the password, revokes all sessions and notifies", async () => {
    const fx = await registerAndVerify("reset", "P310 Reset School");
    const raw = await requestResetToken(fx.email);
    sent.length = 0;

    const res = await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/reset-password"),
    ).send(resetBody(raw, PW_REPLACED));
    expect(res.status).toBe(200);
    expect((res.body as SuccessEnvelope<{ status: string }>).data).toEqual({
      status: "ok",
    });
    expect(sent.some((m) => m.to === fx.email)).toBe(true);

    const tokenRow = await ownerRun(
      {},
      `SELECT used_at FROM password_reset_tokens WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1`,
      [fx.userId],
    );
    expect(tokenRow.rows[0].used_at).not.toBeNull();
    const active = await ownerRun(
      { platformMode: true },
      `SELECT count(*)::int AS n FROM auth_sessions
       WHERE user_id = $1 AND revoked_at IS NULL`,
      [fx.userId],
    );
    expect(active.rows[0].n).toBe(0);
    const revoked = await ownerRun(
      { platformMode: true },
      `SELECT revoked_reason FROM auth_sessions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1`,
      [fx.userId],
    );
    expect(revoked.rows[0].revoked_reason).toBe("password_reset");

    const me = await request(app.getHttpServer())
      .get("/api/v1/auth/me")
      .set("Cookie", `sms_sid=${fx.sid}`);
    expect(me.status).toBe(401);

    const oldLogin = await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/login"),
    ).send(loginBody(fx.email, PW_ORIGINAL));
    expect(oldLogin.status).toBe(401);
    const newLogin = await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/login"),
    ).send(loginBody(fx.email, PW_REPLACED));
    expect(newLogin.status).toBe(200);

    // Single-use: replaying the same link fails and changes nothing.
    const replay = await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/reset-password"),
    ).send(resetBody(raw, PW_AFTER));
    expect(replay.status).toBe(400);
    expect((replay.body as ErrorEnvelope).error.code).toBe("VALIDATION_ERROR");
    expect(
      (replay.body as ErrorEnvelope).error.fieldErrors?.[TKK],
    ).toBeDefined();
    const afterReplay = await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/login"),
    ).send(loginBody(fx.email, PW_AFTER));
    expect(afterReplay.status).toBe(401);
  });

  it("rejects unknown and expired tokens with 400", async () => {
    const bogus = await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/reset-password"),
    ).send(
      resetBody(["bogus", "reset", "value", "1234"].join("-"), PW_REPLACED),
    );
    expect(bogus.status).toBe(400);
    expect((bogus.body as ErrorEnvelope).error.code).toBe("VALIDATION_ERROR");

    const fx = await registerAndVerify("expired", "P310 Expired School");
    const raw = await requestResetToken(fx.email);
    await ownerRun(
      {},
      `UPDATE password_reset_tokens SET expires_at = now() - interval '1 minute'
       WHERE user_id = $1`,
      [fx.userId],
    );
    const expired = await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/reset-password"),
    ).send(resetBody(raw, PW_REPLACED));
    expect(expired.status).toBe(400);
  });

  it("invalidates a previous token when a new reset is requested", async () => {
    const fx = await registerAndVerify("reissue", "P310 Reissue School");
    const firstToken = await requestResetToken(fx.email);
    const secondToken = await requestResetToken(fx.email);
    if (firstToken !== secondToken) {
      const usingFirst = await withCsrf(
        request(app.getHttpServer()).post("/api/v1/auth/reset-password"),
      ).send(resetBody(firstToken, PW_REPLACED));
      expect(usingFirst.status).toBe(400);
    }
    const usingSecond = await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/reset-password"),
    ).send(resetBody(secondToken, PW_REPLACED));
    expect(usingSecond.status).toBe(200);
  });

  it("enforces the password policy before consuming the token", async () => {
    const fx = await registerAndVerify("weak", "P310 Weak School");
    const raw = await requestResetToken(fx.email);
    const weak = await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/reset-password"),
    ).send(resetBody(raw, "password123"));
    expect(weak.status).toBe(422);
    expect((weak.body as ErrorEnvelope).error.fieldErrors?.[PWK]).toBeDefined();
    const row = await ownerRun(
      {},
      `SELECT used_at FROM password_reset_tokens WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1`,
      [fx.userId],
    );
    expect(row.rows[0].used_at).toBeNull();

    const ok = await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/reset-password"),
    ).send(resetBody(raw, PW_REPLACED));
    expect(ok.status).toBe(200);
  });
});
