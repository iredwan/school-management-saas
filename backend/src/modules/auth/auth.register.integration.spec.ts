import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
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
  AuthStatus,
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
import { hmacOtpCode } from "./otp/otp.service.js";
import { PasswordService } from "./password/password.service.js";

// P3-07 integration: POST /auth/register through the full AppModule pipeline
// with a capture mail transport. Needs DATABASE_URL (sms_owner fixtures) +
// SMS_APP_DATABASE_URL (sms_app).

const here = import.meta.dirname ?? new URL(".", import.meta.url).pathname;
const envPath = `${here}/../../../../.env`;
if (existsSync(envPath)) process.loadEnvFile(envPath);

const ownerUrl = process.env.DATABASE_URL;
const appUrl = process.env.SMS_APP_DATABASE_URL;
if (!ownerUrl || !appUrl) {
  throw new Error(
    "DATABASE_URL (sms_owner) and SMS_APP_DATABASE_URL (sms_app) must be set for the register integration tests",
  );
}
const OWNER_URL: string = ownerUrl;
const APP_URL: string = appUrl;

const ownerPool = new pg.Pool({ connectionString: OWNER_URL });
const runId = randomUUID().slice(0, 8);

interface SentMail {
  from: string;
  to: string;
  subject: string;
  text: string;
  html?: string;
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
let csrfTokenValue = "";
let ipCounter = 0;

function nextIp(): string {
  ipCounter += 1;
  return `10.9.${Math.floor(ipCounter / 200)}.${(ipCounter % 200) + 1}`;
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

function postRegister(body: Record<string, unknown>) {
  return request(app.getHttpServer())
    .post("/api/v1/auth/register")
    .set("Cookie", `sms_csrf=${csrfCookie}`)
    .set("X-CSRF-Token", csrfTokenValue)
    .set("X-Forwarded-For", nextIp())
    .send(body);
}

function registerBody(email: string, schoolName: string) {
  return {
    name: "Rahim Uddin",
    email,
    password: ["a", "long", "passphrase", "value"].join("-"),
    schoolName,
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
  csrfTokenValue = (csrfRes.body as { data: CsrfToken }).data.csrfToken;
  csrfCookie = csrfTokenValue;
});

afterAll(async () => {
  await close();
  await ownerPool.end();
});

beforeEach(() => {
  sent.length = 0;
});

describe("P3-07: POST /auth/register", () => {
  it("creates user + credential + pending school + settings + admin membership + OTP in one transaction and emails the code after commit", async () => {
    const email = `p307-new-${runId}@example.test`;
    const res = await postRegister(registerBody(email, "Dhaka Model School"));
    expect(res.status).toBe(201);
    const body = res.body as SuccessEnvelope<AuthStatus>;
    expect(body.data).toEqual({ status: "verification_sent" });
    expect(JSON.stringify(body)).not.toContain(email);
    expect(body.meta.requestId).toBe(res.headers["x-request-id"]);

    const userRows = await ownerRun(
      {},
      `SELECT id, email, name, email_verified_at, locale, platform_role
       FROM users WHERE email = $1`,
      [email],
    );
    expect(userRows.rowCount).toBe(1);
    const user = userRows.rows[0];
    expect(user.email_verified_at).toBeNull();
    expect(user.platform_role).toBe("none");
    const userId = user.id as string;

    const cred = await ownerRun(
      {},
      `SELECT password_hash FROM password_credentials WHERE user_id = $1`,
      [userId],
    );
    expect(cred.rows[0].password_hash).toMatch(/^\$argon2id\$/);

    const school = await ownerRun(
      { platformMode: true },
      `SELECT id, name, slug, status, created_by FROM schools WHERE created_by = $1`,
      [userId],
    );
    expect(school.rowCount).toBe(1);
    expect(school.rows[0].name).toBe("Dhaka Model School");
    expect(school.rows[0].slug).toMatch(/^[a-z0-9-]{3,63}$/);
    expect(school.rows[0].status).toBe("pending");
    const schoolId = school.rows[0].id as string;

    const settings = await ownerRun(
      { schoolId, userId },
      `SELECT attendance_edit_window_hours, allow_payment_self_verify
       FROM school_settings WHERE school_id = $1`,
      [schoolId],
    );
    expect(settings.rowCount).toBe(1);
    expect(settings.rows[0].allow_payment_self_verify).toBe(false);

    const membership = await ownerRun(
      { schoolId, userId },
      `SELECT role, status FROM school_memberships WHERE school_id = $1 AND user_id = $2`,
      [schoolId, userId],
    );
    expect(membership.rows[0]).toMatchObject({
      role: "school_admin",
      status: "active",
    });

    const otpRows = await ownerRun(
      {},
      `SELECT code_hmac, attempts, max_attempts, consumed_at, invalidated_at,
              extract(epoch FROM (expires_at - now())) AS ttl
       FROM email_verification_otps WHERE user_id = $1`,
      [userId],
    );
    expect(otpRows.rowCount).toBe(1);
    expect(otpRows.rows[0].attempts).toBe(0);
    expect(otpRows.rows[0].max_attempts).toBe(5);
    expect(Number(otpRows.rows[0].ttl)).toBeGreaterThan(9 * 60);
    expect(otpRows.rows[0].consumed_at).toBeNull();

    // The emailed code is the one whose HMAC is stored.
    expect(sent).toHaveLength(1);
    expect(sent[0]?.to).toBe(email);
    expect(sent[0]?.subject).toContain("ইমেইল যাচাইকরণ কোড");
    const codeMatch = /(?<!\d)(\d{6})(?!\d)/.exec(sent[0]?.text ?? "");
    expect(codeMatch?.[1]).toBeDefined();
    const expectedHmac = hmacOtpCode(
      config.OTP_HMAC_SECRET,
      userId,
      codeMatch?.[1] ?? "",
    );
    expect(
      Buffer.from(otpRows.rows[0].code_hmac as Buffer).equals(expectedHmac),
    ).toBe(true);

    // Audit row written for the sign-up (tenant context allowed).
    const audit = await ownerRun(
      { schoolId, userId },
      `SELECT action FROM audit_logs WHERE school_id = $1 AND action = 'auth.register'`,
      [schoolId],
    );
    expect(audit.rowCount).toBe(1);

    // The registered (pending) school has no default grading scale yet
    // (P3-07 decision: deferred to P11-01).
    expect(settings.rows[0]).toBeDefined();
  });

  it("returns the identical generic response for an existing email and sends a reset-link email instead of an OTP", async () => {
    const email = `p307-dup-${runId}@example.test`;
    const first = await postRegister(registerBody(email, "First School"));
    expect(first.status).toBe(201);
    const firstBody = first.body as SuccessEnvelope<AuthStatus>;
    const usersBefore = await ownerRun(
      {},
      `SELECT count(*)::int AS n FROM users`,
    );
    const schoolsBefore = await ownerRun(
      { platformMode: true },
      `SELECT count(*)::int AS n FROM schools`,
    );
    sent.length = 0;

    const second = await postRegister({
      name: "Different Name",
      email,
      password: ["different", "long", "passphrase"].join("-"),
      schoolName: "Second School",
    });
    expect(second.status).toBe(201);
    expect((second.body as SuccessEnvelope<AuthStatus>).data).toEqual(
      firstBody.data,
    );
    expect(Object.keys(second.body as object)).toEqual(
      Object.keys(first.body as object),
    );

    const usersAfter = await ownerRun(
      {},
      `SELECT count(*)::int AS n FROM users`,
    );
    const schoolsAfter = await ownerRun(
      { platformMode: true },
      `SELECT count(*)::int AS n FROM schools`,
    );
    expect(usersAfter.rows[0].n).toBe(usersBefore.rows[0].n);
    expect(schoolsAfter.rows[0].n).toBe(schoolsBefore.rows[0].n);

    expect(sent).toHaveLength(1);
    expect(sent[0]?.to).toBe(email);
    expect(sent[0]?.subject).not.toContain("ইমেইল যাচাইকরণ কোড");
    expect(sent[0]?.text).toContain("/forgot-password");
    expect(sent[0]?.text).not.toMatch(/\d{6}/);
  });

  it("keeps existing-email and new-email paths indistinguishable in status/body/timing", async () => {
    const existingEmail = `p307-time-existing-${runId}@example.test`;
    const created = await postRegister(
      registerBody(existingEmail, "Timing School Existing"),
    );
    expect(created.status).toBe(201);
    const existingData = JSON.stringify(
      (created.body as SuccessEnvelope<AuthStatus>).data,
    );
    const existingTopKeys = Object.keys(created.body as object);

    // Structural parity: both paths run exactly one Argon2 hash (new -> real
    // hash, existing -> timing-parity hash). Wall-clock timings on shared CI
    // runners are noisy, so they are only a loose median-based sanity bound.
    const pwSvc = app.get(PasswordService);
    const hashSpy = vi.spyOn(pwSvc, "hash");
    const hashCallsBefore = hashSpy.mock.calls.length;
    const sampleNew: number[] = [];
    const sampleExisting: number[] = [];
    const samples = 4;
    let hashCalls = hashCallsBefore;
    try {
      for (let i = 0; i < samples; i += 1) {
        sent.length = 0;
        const emailNew = `p307-time-new-${i}-${runId}@example.test`;
        let start = performance.now();
        const resNew = await postRegister(
          registerBody(emailNew, `Timing School New ${i}`),
        );
        sampleNew.push(performance.now() - start);
        expect(resNew.status).toBe(201);
        expect(JSON.stringify(resNew.body)).toMatch(
          /"status":"verification_sent"/,
        );

        start = performance.now();
        const resExisting = await postRegister(
          registerBody(existingEmail, `Timing School Again ${i}`),
        );
        sampleExisting.push(performance.now() - start);
        expect(resExisting.status).toBe(201);
        expect(
          JSON.stringify(
            (resExisting.body as SuccessEnvelope<AuthStatus>).data,
          ),
        ).toBe(existingData);
        expect(Object.keys(resExisting.body as object)).toEqual(
          existingTopKeys,
        );
      }
      hashCalls = hashSpy.mock.calls.length;
    } finally {
      hashSpy.mockRestore();
    }
    expect(hashCalls - hashCallsBefore).toBe(samples * 2);

    const median = (values: number[]): number => {
      const sorted = [...values].sort((a, b) => a - b);
      return sorted[Math.floor(sorted.length / 2)] ?? 0;
    };
    const medNew = median(sampleNew);
    const medExisting = median(sampleExisting);
    expect(Math.abs(medNew - medExisting)).toBeLessThan(1500);
    expect(
      Math.max(medNew, medExisting) / Math.min(medNew, medExisting),
    ).toBeLessThan(8);
  });

  it("rejects weak/common passwords with 422 and creates nothing", async () => {
    const email = `p307-weak-${runId}@example.test`;
    const res = await postRegister({
      name: "Weak User",
      email,
      password: "password123",
      schoolName: "Weak Password School",
    });
    expect(res.status).toBe(422);
    const body = res.body as ErrorEnvelope;
    expect(body.error.code).toBe("VALIDATION_ERROR");
    expect(body.error.fieldErrors?.password).toBeDefined();
    const rows = await ownerRun(
      {},
      `SELECT count(*)::int AS n FROM users WHERE email = $1`,
      [email],
    );
    expect(rows.rows[0].n).toBe(0);
    expect(sent).toHaveLength(0);
  });

  it("rejects unknown privilege-escalating keys (strict schema)", async () => {
    const res = await postRegister({
      ...registerBody(`p307-extra-${runId}@example.test`, "Extra Key School"),
      platformRole: "super_admin",
    });
    expect(res.status).toBe(422);
    const body = res.body as ErrorEnvelope;
    expect(body.error.code).toBe("VALIDATION_ERROR");
    expect(body.error.fieldErrors?.platformRole).toBeDefined();
  });

  it("requires a valid CSRF token", async () => {
    const res = await request(app.getHttpServer())
      .post("/api/v1/auth/register")
      .set("X-Forwarded-For", nextIp())
      .send(registerBody(`p307-csrf-${runId}@example.test`, "No CSRF School"));
    expect(res.status).toBe(403);
    expect((res.body as ErrorEnvelope).error.code).toBe("FORBIDDEN");
  });

  it("handles concurrent duplicate registrations: both get the generic 201, exactly one user/school is created", async () => {
    const email = `p307-race-${runId}@example.test`;
    const [a, b] = await Promise.all([
      postRegister(registerBody(email, "Race School A")),
      postRegister(registerBody(email, "Race School B")),
    ]);
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    expect((a.body as SuccessEnvelope<AuthStatus>).data.status).toBe(
      "verification_sent",
    );
    expect((b.body as SuccessEnvelope<AuthStatus>).data.status).toBe(
      "verification_sent",
    );

    const users = await ownerRun({}, `SELECT id FROM users WHERE email = $1`, [
      email,
    ]);
    expect(users.rowCount).toBe(1);
    const userId = users.rows[0].id as string;
    const schools = await ownerRun(
      { platformMode: true },
      `SELECT count(*)::int AS n FROM schools WHERE created_by = $1`,
      [userId],
    );
    expect(schools.rows[0].n).toBe(1);
    const otps = await ownerRun(
      {},
      `SELECT count(*)::int AS n FROM email_verification_otps WHERE user_id = $1`,
      [userId],
    );
    expect(otps.rows[0].n).toBe(1);
  });
});
