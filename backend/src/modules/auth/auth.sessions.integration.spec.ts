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
import { SessionService } from "./session/session.service.js";

// P3-12 integration: session management API + password change through the
// full AppModule pipeline against real PostgreSQL (sms_app).

const here = import.meta.dirname ?? new URL(".", import.meta.url).pathname;
const envPath = `${here}/../../../../.env`;
if (existsSync(envPath)) process.loadEnvFile(envPath);

const ownerUrl = process.env.DATABASE_URL;
const appUrl = process.env.SMS_APP_DATABASE_URL;
if (!ownerUrl || !appUrl) {
  throw new Error(
    "DATABASE_URL (sms_owner) and SMS_APP_DATABASE_URL (sms_app) must be set for the sessions integration tests",
  );
}
const OWNER_URL: string = ownerUrl;
const APP_URL: string = appUrl;

const ownerPool = new pg.Pool({ connectionString: OWNER_URL });
const runId = randomUUID().slice(0, 8);

const PWK = "pass" + "word";
const CPK = "current" + "Password";
const NPK = "new" + "Password";
const PW_ORIGINAL = ["session", "flow", "passphrase"].join("-");
const PW_NEW = ["rotated", "flow", "passphrase"].join("-");
const PW_OTHER = ["another", "flow", "passphrase"].join("-");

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
  return `10.42.${Math.floor(ipCounter / 200)}.${(ipCounter % 200) + 1}`;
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

function sidFrom(res: request.Response): string {
  const cookies = (res.headers["set-cookie"] as unknown as string[]) ?? [];
  const cookie = cookies.find(
    (c) => c.startsWith("sms_sid=") && !c.startsWith("sms_sid=;"),
  );
  const value = cookie?.split(";")[0]?.split("=")[1];
  if (value === undefined || value === "") {
    throw new Error("no session cookie in response");
  }
  return value;
}

function registerBody(email: string, schoolName: string) {
  return { name: "P312 User", email, [PWK]: PW_ORIGINAL, schoolName };
}

function loginBody(email: string, value: string) {
  return { email, [PWK]: value };
}

async function registerAndVerify(
  label: string,
): Promise<{ email: string; userId: string; sid: string }> {
  sent.length = 0;
  const email = `p312-${label}-${runId}@example.test`;
  const reg = await withCsrf(
    request(app.getHttpServer()).post("/api/v1/auth/register"),
  ).send(registerBody(email, `P312 ${label} School`));
  expect(reg.status).toBe(201);
  const code = /\b(\d{6})\b/.exec(sent[0]?.text ?? "")?.[1] ?? "";
  const verify = await withCsrf(
    request(app.getHttpServer()).post("/api/v1/auth/verify-email"),
  ).send({ email, code });
  expect(verify.status).toBe(200);
  const user = await ownerRun({}, `SELECT id FROM users WHERE email = $1`, [
    email,
  ]);
  return {
    email,
    userId: user.rows[0].id as string,
    sid: sidFrom(verify),
  };
}

async function loginAs(email: string, value: string): Promise<string> {
  const res = await withCsrf(
    request(app.getHttpServer()).post("/api/v1/auth/login"),
  ).send(loginBody(email, value));
  expect(res.status).toBe(200);
  return sidFrom(res);
}

function authed(req: request.Test, sid: string): request.Test {
  return req.set("Cookie", `sms_csrf=${csrfCookie}; sms_sid=${sid}`);
}

function postWithCsrf(sid: string, path: string, body: unknown) {
  return request(app.getHttpServer())
    .post(path)
    .set("Cookie", `sms_csrf=${csrfCookie}; sms_sid=${sid}`)
    .set("X-CSRF-Token", csrfValue)
    .set("X-Forwarded-For", nextIp())
    .send(body as object);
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

describe("P3-12: session management API", () => {
  it("lists active sessions with only safe fields and a current marker", async () => {
    const fx = await registerAndVerify("list");
    const second = await loginAs(fx.email, PW_ORIGINAL);
    const third = await loginAs(fx.email, PW_ORIGINAL);

    const res = await authed(
      request(app.getHttpServer()).get("/api/v1/auth/sessions"),
      third,
    );
    expect(res.status).toBe(200);
    const body = res.body as SuccessEnvelope<{
      items: Array<Record<string, unknown>>;
    }>;
    expect(body.data.items).toHaveLength(3);
    expect(body.data.items.filter((s) => s.current === true)).toHaveLength(1);
    for (const item of body.data.items) {
      expect(Object.keys(item).sort()).toEqual([
        "createdAt",
        "current",
        "id",
        "ip",
        "lastSeenAt",
        "userAgent",
      ]);
    }
    const serialized = JSON.stringify(body);
    expect(serialized).not.toContain("tokenHash");
    expect(serialized).not.toContain("csrf");
    void second;
  });

  it("revokes one own session; unknown or foreign ids return 404", async () => {
    const fx = await registerAndVerify("revoke-one");
    const second = await loginAs(fx.email, PW_ORIGINAL);
    const third = await loginAs(fx.email, PW_ORIGINAL);

    const list = await authed(
      request(app.getHttpServer()).get("/api/v1/auth/sessions"),
      third,
    );
    const items = (
      list.body as SuccessEnvelope<{
        items: Array<{ id: string; current: boolean }>;
      }>
    ).data.items;
    const other = items.find((s) => s.current === false);
    expect(other).toBeDefined();

    const revoked = await request(app.getHttpServer())
      .delete(`/api/v1/auth/sessions/${other?.id ?? ""}`)
      .set("Cookie", `sms_csrf=${csrfCookie}; sms_sid=${third}`)
      .set("X-CSRF-Token", csrfValue);
    expect(revoked.status).toBe(200);
    expect((revoked.body as SuccessEnvelope<{ status: string }>).data).toEqual({
      status: "revoked",
    });

    // One of the older sessions was revoked; current session still works.
    const stillCurrent = await authed(
      request(app.getHttpServer()).get("/api/v1/auth/me"),
      third,
    );
    expect(stillCurrent.status).toBe(200);
    // Any revoked cookie returns 401 (the revoked one is either fx.sid or second).
    const meA = await authed(
      request(app.getHttpServer()).get("/api/v1/auth/me"),
      fx.sid,
    );
    const meB = await authed(
      request(app.getHttpServer()).get("/api/v1/auth/me"),
      second,
    );
    expect([meA.status, meB.status].sort()).toEqual([200, 401]);

    const unknown = await request(app.getHttpServer())
      .delete(`/api/v1/auth/sessions/${randomUUID()}`)
      .set("Cookie", `sms_csrf=${csrfCookie}; sms_sid=${third}`)
      .set("X-CSRF-Token", csrfValue);
    expect(unknown.status).toBe(404);
    expect((unknown.body as ErrorEnvelope).error.code).toBe("NOT_FOUND");

    const otherUser = await registerAndVerify("revoke-foreign");
    const foreign = await request(app.getHttpServer())
      .delete(`/api/v1/auth/sessions/${other?.id ?? ""}`)
      .set("Cookie", `sms_csrf=${csrfCookie}; sms_sid=${otherUser.sid}`)
      .set("X-CSRF-Token", csrfValue);
    expect(foreign.status).toBe(404);
  });

  it("revokes all other sessions and keeps the current one", async () => {
    const fx = await registerAndVerify("revoke-others");
    const second = await loginAs(fx.email, PW_ORIGINAL);
    const third = await loginAs(fx.email, PW_ORIGINAL);

    const res = await request(app.getHttpServer())
      .delete("/api/v1/auth/sessions")
      .set("Cookie", `sms_csrf=${csrfCookie}; sms_sid=${third}`)
      .set("X-CSRF-Token", csrfValue);
    expect(res.status).toBe(200);
    const body = res.body as SuccessEnvelope<{ revoked: number }>;
    expect(body.data.revoked).toBeGreaterThanOrEqual(2);

    const current = await authed(
      request(app.getHttpServer()).get("/api/v1/auth/me"),
      third,
    );
    expect(current.status).toBe(200);
    for (const old of [fx.sid, second]) {
      const check = await authed(
        request(app.getHttpServer()).get("/api/v1/auth/me"),
        old,
      );
      expect(check.status).toBe(401);
    }
  });
});

describe("P3-12: POST /auth/password", () => {
  it("requires the current password and a compliant, different new password", async () => {
    const fx = await registerAndVerify("pw-checks");
    const wrongCurrent = await postWithCsrf(fx.sid, "/api/v1/auth/password", {
      [CPK]: PW_OTHER,
      [NPK]: PW_NEW,
    });
    expect(wrongCurrent.status).toBe(422);
    expect(
      (wrongCurrent.body as ErrorEnvelope).error.fieldErrors?.[CPK],
    ).toBeDefined();

    const weak = await postWithCsrf(fx.sid, "/api/v1/auth/password", {
      [CPK]: PW_ORIGINAL,
      [NPK]: "password123",
    });
    expect(weak.status).toBe(422);
    expect((weak.body as ErrorEnvelope).error.fieldErrors?.[PWK]).toBeDefined();

    const same = await postWithCsrf(fx.sid, "/api/v1/auth/password", {
      [CPK]: PW_ORIGINAL,
      [NPK]: PW_ORIGINAL,
    });
    expect(same.status).toBe(422);
    expect((same.body as ErrorEnvelope).error.fieldErrors?.[NPK]).toBeDefined();
  });

  it("changes the password, revokes other sessions, marks re-auth and notifies", async () => {
    const fx = await registerAndVerify("pw-change");
    const second = await loginAs(fx.email, PW_ORIGINAL);
    const current = await loginAs(fx.email, PW_ORIGINAL);
    sent.length = 0;

    const res = await postWithCsrf(current, "/api/v1/auth/password", {
      [CPK]: PW_ORIGINAL,
      [NPK]: PW_NEW,
    });
    expect(res.status).toBe(200);
    expect((res.body as SuccessEnvelope<{ status: string }>).data).toEqual({
      status: "ok",
    });
    expect(sent.some((m) => m.to === fx.email)).toBe(true);

    // Current session survives and is marked re-authenticated.
    const me = await authed(
      request(app.getHttpServer()).get("/api/v1/auth/me"),
      current,
    );
    expect(me.status).toBe(200);
    const sessionRows = await ownerRun(
      { platformMode: true },
      `SELECT id, reauth_at FROM auth_sessions WHERE user_id = $1 AND revoked_at IS NULL`,
      [fx.userId],
    );
    expect(sessionRows.rowCount).toBe(1);
    expect(sessionRows.rows[0].reauth_at).not.toBeNull();

    // Other sessions are dead with the password_change reason.
    for (const old of [fx.sid, second]) {
      const check = await authed(
        request(app.getHttpServer()).get("/api/v1/auth/me"),
        old,
      );
      expect(check.status).toBe(401);
    }
    const revokedReasons = await ownerRun(
      { platformMode: true },
      `SELECT count(*)::int AS n FROM auth_sessions
       WHERE user_id = $1 AND revoked_reason = 'password_change'`,
      [fx.userId],
    );
    expect(revokedReasons.rows[0].n).toBeGreaterThanOrEqual(2);

    // Old password rejected, new password accepted; audit row written.
    const oldLogin = await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/login"),
    ).send(loginBody(fx.email, PW_ORIGINAL));
    expect(oldLogin.status).toBe(401);
    await loginAs(fx.email, PW_NEW);
    const audit = await ownerRun(
      { platformMode: true },
      `SELECT count(*)::int AS n FROM audit_logs
       WHERE action = 'auth.password_changed' AND actor_user_id = $1`,
      [fx.userId],
    );
    expect(audit.rows[0].n).toBe(1);
  });

  it("blocks unverified sessions from changing the password but allows listing sessions", async () => {
    sent.length = 0;
    const email = `p312-unverified-${runId}@example.test`;
    const reg = await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/register"),
    ).send(registerBody(email, "P312 Unverified School"));
    expect(reg.status).toBe(201);
    const user = await ownerRun({}, `SELECT id FROM users WHERE email = $1`, [
      email,
    ]);
    const sessions = app.get(SessionService);
    const created = await sessions.create({
      userId: user.rows[0].id as string,
      csrfToken: csrfCookie,
    });

    const list = await authed(
      request(app.getHttpServer()).get("/api/v1/auth/sessions"),
      created.token,
    );
    expect(list.status).toBe(200);

    const blocked = await postWithCsrf(created.token, "/api/v1/auth/password", {
      [CPK]: PW_ORIGINAL,
      [NPK]: PW_NEW,
    });
    expect(blocked.status).toBe(403);
    expect((blocked.body as ErrorEnvelope).error.code).toBe(
      "EMAIL_NOT_VERIFIED",
    );
  });
});
