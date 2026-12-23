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
import { PasswordService } from "./password/password.service.js";
import {
  REMEMBER_ME_TTL_HOURS,
  SessionService,
} from "./session/session.service.js";

// P3-09 integration: POST /auth/login, POST /auth/logout, GET /auth/me
// through the full AppModule pipeline against real PostgreSQL (sms_app).

const here = import.meta.dirname ?? new URL(".", import.meta.url).pathname;
const envPath = `${here}/../../../../.env`;
if (existsSync(envPath)) process.loadEnvFile(envPath);

const ownerUrl = process.env.DATABASE_URL;
const appUrl = process.env.SMS_APP_DATABASE_URL;
if (!ownerUrl || !appUrl) {
  throw new Error(
    "DATABASE_URL (sms_owner) and SMS_APP_DATABASE_URL (sms_app) must be set for the login integration tests",
  );
}
const OWNER_URL: string = ownerUrl;
const APP_URL: string = appUrl;

const ownerPool = new pg.Pool({ connectionString: OWNER_URL });
const runId = randomUUID().slice(0, 8);

const PW_ADMIN = ["login", "flow", "passphrase"].join("-");
const PW_TEACHER = ["teacher", "login", "passphrase"].join("-");
const PW_WRONG = ["completely", "wrong", "passphrase"].join("-");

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
  return `10.21.${Math.floor(ipCounter / 200)}.${(ipCounter % 200) + 1}`;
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

function sessionCookieFrom(res: request.Response): string {
  const cookies = (res.headers["set-cookie"] as unknown as string[]) ?? [];
  const cookie = cookies.find((c) => c.startsWith("sms_sid="));
  if (cookie === undefined) throw new Error("no sms_sid cookie in response");
  return cookie.split(";")[0] ?? "";
}

function findSetCookie(res: request.Response): string | undefined {
  const cookies = (res.headers["set-cookie"] as unknown as string[]) ?? [];
  return cookies.find((c) => c.startsWith("sms_sid="));
}

async function registerAndVerify(
  label: string,
  schoolName: string,
): Promise<{ email: string; userId: string; schoolId: string }> {
  sent.length = 0;
  const email = `p309-${label}-${runId}@example.test`;
  const reg = await withCsrf(
    request(app.getHttpServer()).post("/api/v1/auth/register"),
  ).send({
    name: "P309 User",
    email,
    password: PW_ADMIN,
    schoolName,
  });
  expect(reg.status).toBe(201);
  const code = /\b(\d{6})\b/.exec(sent[0]?.text ?? "")?.[1] ?? "";
  const verify = await withCsrf(
    request(app.getHttpServer()).post("/api/v1/auth/verify-email"),
  ).send({ email, code });
  expect(verify.status).toBe(200);
  const user = await ownerRun({}, `SELECT id FROM users WHERE email = $1`, [
    email,
  ]);
  const userId = user.rows[0].id as string;
  const school = await ownerRun(
    { platformMode: true },
    `SELECT id FROM schools WHERE created_by = $1`,
    [userId],
  );
  return { email, userId, schoolId: school.rows[0].id as string };
}

async function createTeacherFixture(label: string): Promise<{
  email: string;
  userId: string;
  schoolId: string;
}> {
  const passwords = app.get(PasswordService);
  const email = `p309-${label}-${runId}@example.test`;
  const user = await ownerRun(
    {},
    `INSERT INTO users (email, name, email_verified_at)
     VALUES ($1, 'Teacher User', now()) RETURNING id`,
    [email],
  );
  const userId = user.rows[0].id as string;
  const hash = await passwords.hash(PW_TEACHER);
  await ownerRun(
    {},
    `INSERT INTO password_credentials (user_id, password_hash) VALUES ($1, $2)`,
    [userId, hash],
  );
  const schoolId = randomUUID();
  await ownerRun(
    { schoolId, userId },
    `INSERT INTO schools (id, name, slug, created_by, status)
     VALUES ($1, $2, $3, $4, 'active')`,
    [schoolId, `P309 ${label}`, `p309-${label}-${runId}`, userId],
  );
  await ownerRun(
    { schoolId, userId },
    `INSERT INTO school_memberships (school_id, user_id, role) VALUES ($1, $2, 'teacher')`,
    [schoolId, userId],
  );
  return { email, userId, schoolId };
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

describe("P3-09: POST /auth/login", () => {
  it("signs in a verified user, starts a session and returns AuthMe", async () => {
    const fx = await registerAndVerify("login-ok", "P309 Login School");
    const res = await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/login"),
    ).send({ email: fx.email, password: PW_ADMIN });
    expect(res.status).toBe(200);
    const body = res.body as SuccessEnvelope<AuthMe>;
    expect(body.data.user.email).toBe(fx.email);
    expect(body.data.user.emailVerified).toBe(true);
    expect(body.data.activeSchoolId).toBe(fx.schoolId);
    expect(body.data.permissions).toContain("users.manage");
    const cookie = findSetCookie(res);
    expect(cookie).toBeDefined();
    expect(cookie?.toLowerCase()).toContain("httponly");
    expect(cookie).toContain("SameSite=Lax");

    const userRow = await ownerRun(
      {},
      `SELECT last_login_at FROM users WHERE id = $1`,
      [fx.userId],
    );
    expect(userRow.rows[0].last_login_at).not.toBeNull();
    const audit = await ownerRun(
      { schoolId: fx.schoolId, userId: fx.userId },
      `SELECT count(*)::int AS n FROM audit_logs WHERE action = 'auth.login' AND actor_user_id = $1`,
      [fx.userId],
    );
    expect(audit.rows[0].n).toBe(1);

    // Rotation: logging in again with the existing cookie revokes it first.
    const sidCookie = sessionCookieFrom(res);
    const second = await request(app.getHttpServer())
      .post("/api/v1/auth/login")
      .set("Cookie", `${sidCookie}; sms_csrf=${csrfCookie}`)
      .set("X-CSRF-Token", csrfValue)
      .set("X-Forwarded-For", nextIp())
      .send({ email: fx.email, password: PW_ADMIN });
    expect(second.status).toBe(200);
    const sessions = await ownerRun(
      { platformMode: true },
      `SELECT revoked_at, revoked_reason FROM auth_sessions WHERE user_id = $1 ORDER BY created_at`,
      [fx.userId],
    );
    expect(sessions.rowCount).toBeGreaterThanOrEqual(2);
    expect(
      sessions.rows.some((row) => row.revoked_reason === "login_rotate"),
    ).toBe(true);
  });

  it("answers generic 401 for wrong password and unknown email", async () => {
    const fx = await registerAndVerify("generic", "P309 Generic School");
    const wrong = await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/login"),
    ).send({ email: fx.email, password: PW_WRONG });
    expect(wrong.status).toBe(401);
    const wrongBody = wrong.body as ErrorEnvelope;
    expect(wrongBody.error.code).toBe("UNAUTHENTICATED");
    expect(wrongBody.error.message).toBe("Invalid email or password.");

    const unknown = await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/login"),
    ).send({
      email: `p309-nobody-${runId}@example.test`,
      password: PW_WRONG,
    });
    expect(unknown.status).toBe(401);
    const unknownBody = unknown.body as ErrorEnvelope;
    expect(unknownBody.error).toEqual(wrongBody.error);

    // Failure audit rows are platform events without PII.
    const audits = await ownerRun(
      { platformMode: true },
      `SELECT school_id, summary FROM audit_logs
       WHERE action = 'auth.login_failed' AND summary->>'reason' = 'credentials'`,
    );
    expect(audits.rowCount).toBeGreaterThanOrEqual(2);
    for (const row of audits.rows) {
      expect(row.school_id).toBeNull();
      expect(JSON.stringify(row.summary)).not.toContain("example.test");
    }
  });

  it("rejects disabled accounts with 403 and unverified accounts with EMAIL_NOT_VERIFIED", async () => {
    const fx = await registerAndVerify("disabled", "P309 Disabled School");
    await ownerRun({}, `UPDATE users SET status = 'disabled' WHERE id = $1`, [
      fx.userId,
    ]);
    const disabled = await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/login"),
    ).send({ email: fx.email, password: PW_ADMIN });
    expect(disabled.status).toBe(403);
    expect((disabled.body as ErrorEnvelope).error.code).toBe("FORBIDDEN");
    expect((disabled.body as ErrorEnvelope).error.message).toContain(
      "Account suspended",
    );
    await ownerRun({}, `UPDATE users SET status = 'active' WHERE id = $1`, [
      fx.userId,
    ]);

    // Unverified account
    sent.length = 0;
    const email = `p309-unverified-${runId}@example.test`;
    const reg = await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/register"),
    ).send({
      name: "Unverified",
      email,
      password: PW_ADMIN,
      schoolName: "P309 Unverified School",
    });
    expect(reg.status).toBe(201);
    const unverified = await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/login"),
    ).send({ email, password: PW_ADMIN });
    expect(unverified.status).toBe(403);
    expect((unverified.body as ErrorEnvelope).error.code).toBe(
      "EMAIL_NOT_VERIFIED",
    );
  });

  it("allows remember-me only for non-admin/accountant roles", async () => {
    const admin = await registerAndVerify(
      "remember-admin",
      "P309 Remember School",
    );
    const adminLogin = await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/login"),
    ).send({ email: admin.email, password: PW_ADMIN, rememberMe: true });
    expect(adminLogin.status).toBe(200);
    const adminCookie = findSetCookie(adminLogin);
    expect(adminCookie).toBeDefined();
    expect(adminCookie).not.toContain("Max-Age");
    const adminSession = await ownerRun(
      { platformMode: true },
      `SELECT absolute_expires_at FROM auth_sessions
       WHERE user_id = $1 AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 1`,
      [admin.userId],
    );
    const adminHours =
      (adminSession.rows[0].absolute_expires_at.getTime() - Date.now()) /
      3600_000;
    expect(adminHours).toBeLessThan(13);

    const teacher = await createTeacherFixture("remember-teacher");
    const teacherLogin = await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/login"),
    ).send({ email: teacher.email, password: PW_TEACHER, rememberMe: true });
    expect(teacherLogin.status).toBe(200);
    const teacherCookie = findSetCookie(teacherLogin);
    expect(teacherCookie).toContain("Max-Age");
    const teacherSession = await ownerRun(
      { platformMode: true },
      `SELECT absolute_expires_at FROM auth_sessions
       WHERE user_id = $1 AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 1`,
      [teacher.userId],
    );
    const teacherHours =
      (teacherSession.rows[0].absolute_expires_at.getTime() - Date.now()) /
      3600_000;
    expect(teacherHours).toBeGreaterThan(REMEMBER_ME_TTL_HOURS - 1);
    expect(teacherHours).toBeLessThanOrEqual(REMEMBER_ME_TTL_HOURS);
  });

  it("rejects unknown keys on the login body (strict schema)", async () => {
    const res = await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/login"),
    ).send({
      email: `p309-extra-${runId}@example.test`,
      password: PW_WRONG,
      schoolId: "00000000-0000-7000-8000-000000000001",
    });
    expect(res.status).toBe(422);
    expect((res.body as ErrorEnvelope).error.code).toBe("VALIDATION_ERROR");
  });
});

describe("P3-09: POST /auth/logout + GET /auth/me", () => {
  it("returns AuthMe for a live session and 401 without one", async () => {
    const fx = await registerAndVerify("me", "P309 Me School");
    const login = await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/login"),
    ).send({ email: fx.email, password: PW_ADMIN });
    const sidCookie = sessionCookieFrom(login);

    const me = await request(app.getHttpServer())
      .get("/api/v1/auth/me")
      .set("Cookie", sidCookie);
    expect(me.status).toBe(200);
    const body = me.body as SuccessEnvelope<AuthMe>;
    expect(body.data.user.id).toBe(fx.userId);
    expect(body.data.memberships).toHaveLength(1);
    expect(body.data.memberships[0]?.schoolName).toBe("P309 Me School");
    expect(body.data.activeSchoolId).toBe(fx.schoolId);
    expect(body.data.permissions).toContain("students.write");

    const anonymous = await request(app.getHttpServer()).get("/api/v1/auth/me");
    expect(anonymous.status).toBe(401);
    expect((anonymous.body as ErrorEnvelope).error.code).toBe(
      "UNAUTHENTICATED",
    );
  });

  it("allows an unverified session to read /auth/me (@AllowUnverified)", async () => {
    const sessions = app.get(SessionService);
    sent.length = 0;
    const email = `p309-me-unverified-${runId}@example.test`;
    const reg = await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/register"),
    ).send({
      name: "Me Unverified",
      email,
      password: PW_ADMIN,
      schoolName: "P309 Me Unverified School",
    });
    expect(reg.status).toBe(201);
    const user = await ownerRun({}, `SELECT id FROM users WHERE email = $1`, [
      email,
    ]);
    const created = await sessions.create({
      userId: user.rows[0].id as string,
      csrfToken: csrfValue,
    });
    const me = await request(app.getHttpServer())
      .get("/api/v1/auth/me")
      .set("Cookie", `sms_sid=${created.token}`);
    expect(me.status).toBe(200);
    expect((me.body as SuccessEnvelope<AuthMe>).data.user.emailVerified).toBe(
      false,
    );
  });

  it("revokes the session server-side and clears the cookie on logout", async () => {
    const fx = await registerAndVerify("logout", "P309 Logout School");
    const login = await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/login"),
    ).send({ email: fx.email, password: PW_ADMIN });
    const sidCookie = sessionCookieFrom(login);
    const sessionBefore = await ownerRun(
      { platformMode: true },
      `SELECT id FROM auth_sessions WHERE user_id = $1 AND revoked_at IS NULL
       ORDER BY created_at DESC LIMIT 1`,
      [fx.userId],
    );
    const sessionId = sessionBefore.rows[0].id as string;

    const logout = await request(app.getHttpServer())
      .post("/api/v1/auth/logout")
      .set("Cookie", `${sidCookie}; sms_csrf=${csrfCookie}`)
      .set("X-CSRF-Token", csrfValue);
    expect(logout.status).toBe(200);
    expect((logout.body as SuccessEnvelope<{ status: string }>).data).toEqual({
      status: "ok",
    });
    const cleared = (logout.headers["set-cookie"] as unknown as string[]) ?? [];
    expect(
      cleared.some(
        (c) =>
          c.startsWith("sms_sid=;") ||
          c.toLowerCase().includes("expires=thu, 01 jan 1970"),
      ),
    ).toBe(true);

    const sessionAfter = await ownerRun(
      { platformMode: true },
      `SELECT revoked_at, revoked_reason FROM auth_sessions WHERE id = $1`,
      [sessionId],
    );
    expect(sessionAfter.rows[0].revoked_at).not.toBeNull();
    expect(sessionAfter.rows[0].revoked_reason).toBe("logout");

    // Revoked session no longer works.
    const me = await request(app.getHttpServer())
      .get("/api/v1/auth/me")
      .set("Cookie", sidCookie);
    expect(me.status).toBe(401);
    const logoutAgain = await request(app.getHttpServer())
      .post("/api/v1/auth/logout")
      .set("Cookie", `${sidCookie}; sms_csrf=${csrfCookie}`)
      .set("X-CSRF-Token", csrfValue);
    expect(logoutAgain.status).toBe(401);
  });
});
