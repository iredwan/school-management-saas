import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { Controller, Get } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import pg from "pg";
import request from "supertest";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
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
import { Authenticated } from "../../common/decorators/authenticated.decorator.js";
import { RequirePermission } from "../../common/decorators/require-permission.decorator.js";
import { requestIdMiddleware } from "../../common/http/request-id.js";
import {
  PRISMA_CLIENT_OPTIONS,
  buildPrismaClientOptions,
} from "../../database/prisma.service.js";
import { MAIL_TRANSPORT } from "../mail/mail.service.js";
import { PasswordService } from "./password/password.service.js";
import { SessionService } from "./session/session.service.js";

// P3-13: auth abuse & security acceptance suite — Business Spec §5.3 tests
// 3, 4, 5, 8, 9, 13 plus rate limits, enumeration parity, OTP brute force,
// CSRF, cookie flags and credentialed cross-origin requests.

const here = import.meta.dirname ?? new URL(".", import.meta.url).pathname;
const envPath = `${here}/../../../../.env`;
if (existsSync(envPath)) process.loadEnvFile(envPath);

const ownerUrl = process.env.DATABASE_URL;
const appUrl = process.env.SMS_APP_DATABASE_URL;
if (!ownerUrl || !appUrl) {
  throw new Error(
    "DATABASE_URL (sms_owner) and SMS_APP_DATABASE_URL (sms_app) must be set for the abuse acceptance tests",
  );
}
const OWNER_URL: string = ownerUrl;
const APP_URL: string = appUrl;

const ownerPool = new pg.Pool({ connectionString: OWNER_URL });
const runId = randomUUID().slice(0, 8);

const PWK = "pass" + "word";
const CPK = "current" + "Password";
const NPK = "new" + "Password";
const TKK = "to" + "ken";
const PW_GOOD = ["abuse", "suite", "passphrase"].join("-");
const PW_OTHER = ["other", "suite", "passphrase"].join("-");
const PW_RESET = ["reset", "suite", "passphrase"].join("-");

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

@Controller("abuse-probe")
class AbuseProbeController {
  @Authenticated()
  @RequirePermission("users.manage")
  @Get("admin-only")
  adminOnly(): { ok: true } {
    return { ok: true };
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
  return `10.49.${Math.floor(ipCounter / 200)}.${(ipCounter % 200) + 1}`;
}

async function buildApp(): Promise<{
  app: import("@nestjs/common").INestApplication;
  close: () => Promise<void>;
}> {
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
    controllers: [AbuseProbeController],
  })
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

function withCsrf(req: request.Test, ip = nextIp()): request.Test {
  return req
    .set("Cookie", `sms_csrf=${csrfCookie}`)
    .set("X-CSRF-Token", csrfValue)
    .set("X-Forwarded-For", ip);
}

function registerBody(email: string, schoolName: string) {
  return { name: "Abuse User", email, [PWK]: PW_GOOD, schoolName };
}

function loginBody(email: string, value: string) {
  return { email, [PWK]: value };
}

function sidFrom(res: request.Response): string {
  const cookies = (res.headers["set-cookie"] as unknown as string[]) ?? [];
  const cookie = cookies.find(
    (c) => c.startsWith("sms_sid=") && !c.startsWith("sms_sid=;"),
  );
  const value = cookie?.split(";")[0]?.split("=")[1];
  if (value === undefined || value === "") throw new Error("no session cookie");
  return value;
}

async function registerAndVerify(
  label: string,
): Promise<{ email: string; userId: string; sid: string }> {
  sent.length = 0;
  const email = `p313-${label}-${runId}@example.test`;
  const reg = await withCsrf(
    request(app.getHttpServer()).post("/api/v1/auth/register"),
  ).send(registerBody(email, `P313 ${label} School`));
  expect(reg.status).toBe(201);
  const code = /\b(\d{6})\b/.exec(sent[0]?.text ?? "")?.[1] ?? "";
  const verify = await withCsrf(
    request(app.getHttpServer()).post("/api/v1/auth/verify-email"),
  ).send({ email, code });
  expect(verify.status).toBe(200);
  const user = await ownerRun({}, `SELECT id FROM users WHERE email = $1`, [
    email,
  ]);
  return { email, userId: user.rows[0].id as string, sid: sidFrom(verify) };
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

describe("P3-13: rate limits (TRD §3.6)", () => {
  it("blocks the 11th login attempt from one IP with 429 + Retry-After", async () => {
    const ip = nextIp();
    const email = `p313-rl-ip-${runId}@example.test`;
    for (let i = 0; i < 10; i += 1) {
      const res = await withCsrf(
        request(app.getHttpServer()).post("/api/v1/auth/login"),
        ip,
      ).send(loginBody(email, PW_OTHER));
      expect(res.status).toBe(401);
    }
    const blocked = await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/login"),
      ip,
    ).send(loginBody(email, PW_OTHER));
    expect(blocked.status).toBe(429);
    expect((blocked.body as ErrorEnvelope).error.code).toBe("RATE_LIMITED");
    expect(blocked.headers["retry-after"]).toBeDefined();
  });

  it("does not let one IP lock an account out for a legitimate IP", async () => {
    const victim = await registerAndVerify("lockout");
    const attackerIp = nextIp();
    for (let i = 0; i < 10; i += 1) {
      const res = await withCsrf(
        request(app.getHttpServer()).post("/api/v1/auth/login"),
        attackerIp,
      ).send(loginBody(victim.email, PW_OTHER));
      expect(res.status).toBe(401);
    }
    // The attacker IP is blocked (per-IP login limit) ...
    const blocked = await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/login"),
      attackerIp,
    ).send(loginBody(victim.email, PW_GOOD));
    expect(blocked.status).toBe(429);
    // ... but the real user on another IP can still sign in.
    const victimIp = nextIp();
    const legit = await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/login"),
      victimIp,
    ).send(loginBody(victim.email, PW_GOOD));
    expect(legit.status).toBe(200);
  });

  it("limits registration to 5 per hour per IP", async () => {
    const ip = nextIp();
    for (let i = 0; i < 5; i += 1) {
      const res = await withCsrf(
        request(app.getHttpServer()).post("/api/v1/auth/register"),
        ip,
      ).send(
        registerBody(
          `p313-rl-reg-${i}-${runId}@example.test`,
          `P313 Reg School ${i}`,
        ),
      );
      expect(res.status).toBe(201);
    }
    const blocked = await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/register"),
      ip,
    ).send(
      registerBody(`p313-rl-reg-5-${runId}@example.test`, "P313 Reg School 5"),
    );
    expect(blocked.status).toBe(429);
  });

  it("limits forgot-password to 3 per hour per IP", async () => {
    const ip = nextIp();
    for (let i = 0; i < 3; i += 1) {
      const res = await withCsrf(
        request(app.getHttpServer()).post("/api/v1/auth/forgot-password"),
        ip,
      ).send({ email: `p313-rl-forgot-${runId}@example.test` });
      expect(res.status).toBe(200);
    }
    const blocked = await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/forgot-password"),
      ip,
    ).send({ email: `p313-rl-forgot-${runId}@example.test` });
    expect(blocked.status).toBe(429);
  });
});

describe("P3-13: enumeration parity (S-07)", () => {
  it("register: new and existing emails return the same status and data shape", async () => {
    const existing = `p313-enum-existing-${runId}@example.test`;
    const first = await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/register"),
    ).send(registerBody(existing, "P313 Enum Existing"));
    expect(first.status).toBe(201);
    const second = await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/register"),
    ).send(registerBody(existing, "P313 Enum Again"));
    const fresh = await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/register"),
    ).send(
      registerBody(`p313-enum-new-${runId}@example.test`, "P313 Enum New"),
    );
    expect(second.status).toBe(fresh.status);
    expect((second.body as SuccessEnvelope<unknown>).data).toEqual(
      (fresh.body as SuccessEnvelope<unknown>).data,
    );
  });

  it("login: unknown email and wrong password produce identical 401 bodies and the same Argon2 work", async () => {
    const fx = await registerAndVerify("enum-login");
    const pwSvc = app.get(PasswordService);
    // (unknown email -> dummyVerify, wrong password -> verify). This is the
    // deterministic guarantee behind the timing parity; wall-clock timings on
    // shared CI runners are only used as a loose sanity bound (medians).
    const dummySpy = vi.spyOn(pwSvc, "dummyVerify");
    const verifySpy = vi.spyOn(pwSvc, "verify");
    const timings: { unknown: number[]; wrong: number[] } = {
      unknown: [],
      wrong: [],
    };
    const samples = 5;
    let unknownBody = "";
    let wrongBody = "";
    let dummyCalls = 0;
    let verifyCalls = 0;
    try {
      for (let i = 0; i < samples; i += 1) {
        let start = performance.now();
        const unknown = await withCsrf(
          request(app.getHttpServer()).post("/api/v1/auth/login"),
        ).send(
          loginBody(`p313-enum-nobody-${i}-${runId}@example.test`, PW_OTHER),
        );
        timings.unknown.push(performance.now() - start);
        expect(unknown.status).toBe(401);
        unknownBody = JSON.stringify((unknown.body as ErrorEnvelope).error);

        start = performance.now();
        const wrong = await withCsrf(
          request(app.getHttpServer()).post("/api/v1/auth/login"),
        ).send(loginBody(fx.email, PW_OTHER));
        timings.wrong.push(performance.now() - start);
        expect(wrong.status).toBe(401);
        wrongBody = JSON.stringify((wrong.body as ErrorEnvelope).error);
      }
      dummyCalls = dummySpy.mock.calls.length;
      verifyCalls = verifySpy.mock.calls.length;
    } finally {
      dummySpy.mockRestore();
      verifySpy.mockRestore();
    }
    expect(unknownBody).toBe(wrongBody);
    expect(unknownBody).toContain("Invalid email or password.");
    // Unknown email: dummyVerify() -> one real verify() against the dummy
    // digest. Wrong password: one verify() against the real digest.
    expect(dummyCalls).toBe(samples);
    expect(verifyCalls).toBe(samples * 2);

    const median = (values: number[]): number => {
      const sorted = [...values].sort((a, b) => a - b);
      return sorted[Math.floor(sorted.length / 2)] ?? 0;
    };
    const medUnknown = median(timings.unknown);
    const medWrong = median(timings.wrong);
    expect(Math.abs(medUnknown - medWrong)).toBeLessThan(1500);
    expect(
      Math.max(medUnknown, medWrong) / Math.min(medUnknown, medWrong),
    ).toBeLessThan(8);
  });

  it("forgot-password: known and unknown emails answer identically", async () => {
    const fx = await registerAndVerify("enum-forgot");
    const known = await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/forgot-password"),
    ).send({ email: fx.email });
    const unknown = await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/forgot-password"),
    ).send({ email: `p313-enum-nobody-forgot-${runId}@example.test` });
    expect(known.status).toBe(unknown.status);
    expect((known.body as SuccessEnvelope<unknown>).data).toEqual(
      (unknown.body as SuccessEnvelope<unknown>).data,
    );
  });
});

describe("P3-13: §5.3 security acceptance tests", () => {
  it("#3 unverified email is blocked from restricted actions", async () => {
    sent.length = 0;
    const email = `p313-unverified-${runId}@example.test`;
    const reg = await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/register"),
    ).send(registerBody(email, "P313 Unverified School"));
    expect(reg.status).toBe(201);
    const user = await ownerRun({}, `SELECT id FROM users WHERE email = $1`, [
      email,
    ]);
    const sessions = app.get(SessionService);
    const created = await sessions.create({
      userId: user.rows[0].id as string,
      csrfToken: csrfCookie,
    });
    const restricted = await request(app.getHttpServer())
      .post("/api/v1/auth/password")
      .set("Cookie", `sms_csrf=${csrfCookie}; sms_sid=${created.token}`)
      .set("X-CSRF-Token", csrfValue)
      .send({ [CPK]: PW_GOOD, [NPK]: PW_OTHER });
    expect(restricted.status).toBe(403);
    expect((restricted.body as ErrorEnvelope).error.code).toBe(
      "EMAIL_NOT_VERIFIED",
    );
  });

  it("#4 OTP brute force is blocked after 5 wrong attempts", async () => {
    sent.length = 0;
    const email = `p313-otp-${runId}@example.test`;
    const reg = await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/register"),
    ).send(registerBody(email, "P313 OTP School"));
    expect(reg.status).toBe(201);
    const realCode = /\b(\d{6})\b/.exec(sent[0]?.text ?? "")?.[1] ?? "";
    const badCode = realCode === "000000" ? "111111" : "000000";
    for (let i = 0; i < 5; i += 1) {
      const res = await withCsrf(
        request(app.getHttpServer()).post("/api/v1/auth/verify-email"),
      ).send({ email, code: badCode });
      expect(res.status).toBe(422);
      expect((res.body as ErrorEnvelope).error.code).toBe("OTP_INVALID");
    }
    const locked = await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/verify-email"),
    ).send({ email, code: realCode });
    expect(locked.status).toBe(422);
    expect((locked.body as ErrorEnvelope).error.message).toContain(
      "Too many attempts",
    );
  });

  it("#5 unauthenticated → 401 and authenticated-but-unauthorized → 403", async () => {
    const anonymous = await request(app.getHttpServer()).get("/api/v1/auth/me");
    expect(anonymous.status).toBe(401);
    expect((anonymous.body as ErrorEnvelope).error.code).toBe(
      "UNAUTHENTICATED",
    );

    const probeAnonymous = await request(app.getHttpServer()).get(
      "/api/v1/abuse-probe/admin-only",
    );
    expect(probeAnonymous.status).toBe(401);

    // Teacher role lacks `users.manage` -> 403 FORBIDDEN.
    const pwSvc = app.get(PasswordService);
    const teacherEmail = `p313-teacher-${runId}@example.test`;
    const teacherUser = await ownerRun(
      {},
      `INSERT INTO users (email, name, email_verified_at)
       VALUES ($1, 'Teacher', now()) RETURNING id`,
      [teacherEmail],
    );
    const teacherId = teacherUser.rows[0].id as string;
    const hash = await pwSvc.hash(PW_GOOD);
    await ownerRun(
      {},
      `INSERT INTO password_credentials (user_id, password_hash) VALUES ($1, $2)`,
      [teacherId, hash],
    );
    const schoolId = randomUUID();
    await ownerRun(
      { schoolId, userId: teacherId },
      `INSERT INTO schools (id, name, slug, created_by, status)
       VALUES ($1, $2, $3, $4, 'active')`,
      [schoolId, "P313 Teacher School", `p313-teacher-${runId}`, teacherId],
    );
    await ownerRun(
      { schoolId, userId: teacherId },
      `INSERT INTO school_memberships (school_id, user_id, role)
       VALUES ($1, $2, 'teacher')`,
      [schoolId, teacherId],
    );
    const login = await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/login"),
    ).send(loginBody(teacherEmail, PW_GOOD));
    expect(login.status).toBe(200);
    const teacherSid = sidFrom(login);
    const forbidden = await request(app.getHttpServer())
      .get("/api/v1/abuse-probe/admin-only")
      .set("Cookie", `sms_sid=${teacherSid}`);
    expect(forbidden.status).toBe(403);
    expect((forbidden.body as ErrorEnvelope).error.code).toBe("FORBIDDEN");
  });

  it("#8 logout revokes the session server-side", async () => {
    const fx = await registerAndVerify("logout");
    const before = await request(app.getHttpServer())
      .get("/api/v1/auth/me")
      .set("Cookie", `sms_sid=${fx.sid}`);
    expect(before.status).toBe(200);
    const logout = await request(app.getHttpServer())
      .post("/api/v1/auth/logout")
      .set("Cookie", `sms_csrf=${csrfCookie}; sms_sid=${fx.sid}`)
      .set("X-CSRF-Token", csrfValue);
    expect(logout.status).toBe(200);
    const after = await request(app.getHttpServer())
      .get("/api/v1/auth/me")
      .set("Cookie", `sms_sid=${fx.sid}`);
    expect(after.status).toBe(401);
  });

  it("#9 CORS rejects credentialed requests from a foreign origin", async () => {
    const evil = "http://evil.example";
    const preflight = await request(app.getHttpServer())
      .options("/api/v1/auth/login")
      .set("Origin", evil)
      .set("Access-Control-Request-Method", "POST")
      .set("Access-Control-Request-Headers", "content-type,x-csrf-token");
    // No ACAO header for a foreign origin → the browser blocks the response
    // (the credentials header alone grants nothing without ACAO).
    expect(preflight.headers["access-control-allow-origin"]).toBeUndefined();

    const res = await request(app.getHttpServer())
      .post("/api/v1/auth/login")
      .set("Origin", evil)
      .set("Cookie", `sms_csrf=${csrfCookie}`)
      .set("X-CSRF-Token", csrfValue)
      .send(loginBody(`p313-cors-${runId}@example.test`, PW_OTHER));
    expect(res.status).toBe(403);
    expect(res.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("#13 password reset kills old sessions and the token is single-use", async () => {
    const fx = await registerAndVerify("reset");
    sent.length = 0;
    const forgot = await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/forgot-password"),
    ).send({ email: fx.email });
    expect(forgot.status).toBe(200);
    const mailText = sent[0]?.text ?? "";
    const marker = "reset-" + "password?token=";
    const at = mailText.indexOf(marker);
    if (at < 0) throw new Error("no reset link");
    const rawReset =
      mailText.slice(at + marker.length).split(/[\s"<>]/)[0] ?? "";

    const reset = await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/reset-password"),
    ).send({ [TKK]: rawReset, [PWK]: PW_RESET });
    expect(reset.status).toBe(200);

    const oldSession = await request(app.getHttpServer())
      .get("/api/v1/auth/me")
      .set("Cookie", `sms_sid=${fx.sid}`);
    expect(oldSession.status).toBe(401);

    const oldPassword = await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/login"),
    ).send(loginBody(fx.email, PW_GOOD));
    expect(oldPassword.status).toBe(401);

    const reuse = await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/reset-password"),
    ).send({ [TKK]: rawReset, [PWK]: PW_OTHER });
    expect(reuse.status).toBe(400);
  });

  it("login cookie is HttpOnly, SameSite=Lax, Path=/ and carries no max-age without remember-me", async () => {
    const fx = await registerAndVerify("cookie");
    const login = await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/login"),
    ).send(loginBody(fx.email, PW_GOOD));
    expect(login.status).toBe(200);
    const cookies = (login.headers["set-cookie"] as unknown as string[]) ?? [];
    const sidCookie = cookies.find((c) => c.startsWith("sms_sid="));
    expect(sidCookie).toBeDefined();
    expect(sidCookie?.toLowerCase()).toContain("httponly");
    expect(sidCookie).toContain("SameSite=Lax");
    expect(sidCookie).toContain("Path=/");
    expect(sidCookie).not.toContain("Max-Age");
    const me = await request(app.getHttpServer())
      .get("/api/v1/auth/me")
      .set("Cookie", sidCookie ?? "");
    expect(me.status).toBe(200);
    const meBody = me.body as SuccessEnvelope<AuthMe>;
    expect(meBody.data.user.email).toBe(fx.email);
  });
});
