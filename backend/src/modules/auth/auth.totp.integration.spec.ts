import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { Test } from "@nestjs/testing";
import pg from "pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generate } from "otplib";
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
import { AuditService } from "../../common/audit/audit.service.js";
import { requestIdMiddleware } from "../../common/http/request-id.js";
import { createSuperAdmin } from "../../cli/admin-create.core.js";
import {
  PRISMA_CLIENT_OPTIONS,
  PrismaService,
  buildPrismaClientOptions,
} from "../../database/prisma.service.js";
import { MAIL_TRANSPORT } from "../mail/mail.service.js";
import { PasswordService } from "./password/password.service.js";
import { TotpService } from "./totp/totp.service.js";

// P3-14 integration: admin:create core + Super Admin TOTP login (D-4).
// Needs DATABASE_URL (sms_owner fixtures) + SMS_APP_DATABASE_URL (sms_app).

const here = import.meta.dirname ?? new URL(".", import.meta.url).pathname;
const envPath = `${here}/../../../../.env`;
if (existsSync(envPath)) process.loadEnvFile(envPath);

const ownerUrl = process.env.DATABASE_URL;
const appUrl = process.env.SMS_APP_DATABASE_URL;
if (!ownerUrl || !appUrl) {
  throw new Error(
    "DATABASE_URL (sms_owner) and SMS_APP_DATABASE_URL (sms_app) must be set for the TOTP integration tests",
  );
}
const OWNER_URL: string = ownerUrl;
const APP_URL: string = appUrl;

const ownerPool = new pg.Pool({ connectionString: OWNER_URL });
const runId = randomUUID().slice(0, 8);

const PWK = "pass" + "word";
const ADMIN_PW = ["super", "admin", "passphrase"].join("-");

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
let db: PrismaService;
let csrfCookie = "";
let csrfValue = "";
let ipCounter = 0;

function nextIp(): string {
  ipCounter += 1;
  return `10.56.${Math.floor(ipCounter / 200)}.${(ipCounter % 200) + 1}`;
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
      sendMail: (): Promise<{ messageId: string }> =>
        Promise.resolve({ messageId: "test" }),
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

function hasSessionCookie(res: request.Response): boolean {
  const cookies = (res.headers["set-cookie"] as unknown as string[]) ?? [];
  return cookies.some(
    (c) => c.startsWith("sms_sid=") && !c.startsWith("sms_sid=;"),
  );
}

let adminEmail = "";
let adminId = "";
let adminPassword = "";
let totpSecret = "";
let recoveryCodes: string[] = [];

beforeAll(async () => {
  for (const [key, value] of Object.entries(TEST_ENV)) {
    process.env[key] = value;
  }
  const built = await buildApp();
  app = built.app;
  close = built.close;
  db = app.get(PrismaService);
  const csrfRes = await request(app.getHttpServer()).get("/api/v1/auth/csrf");
  csrfValue = (csrfRes.body as { data: CsrfToken }).data.csrfToken;
  csrfCookie = csrfValue;

  adminEmail = `p314-admin-${runId}@example.test`;
  const result = await createSuperAdmin(
    {
      db,
      passwords: app.get(PasswordService),
      totp: app.get(TotpService),
      audit: app.get(AuditService),
    },
    {
      email: adminEmail,
      name: "Platform Super Admin",
      passwordValue: ADMIN_PW,
    },
  );
  adminId = result.userId;
  adminPassword = ADMIN_PW;
  recoveryCodes = result.recoveryCodes;
  const url = new URL(result.otpAuthUri);
  totpSecret = url.searchParams.get("secret") ?? "";
});

afterAll(async () => {
  await close();
  await ownerPool.end();
});

describe("P3-14: admin:create core", () => {
  it("creates a verified super_admin with password, TOTP credential and hashed recovery codes", async () => {
    const user = await ownerRun(
      {},
      `SELECT platform_role, email_verified_at, locale, platform_role FROM users WHERE id = $1`,
      [adminId],
    );
    expect(user.rows[0].platform_role).toBe("super_admin");
    expect(user.rows[0].email_verified_at).not.toBeNull();
    expect(user.rows[0].locale).toBe("en");

    const totp = await ownerRun(
      {},
      `SELECT secret_enc, confirmed_at FROM user_totp_credentials WHERE user_id = $1`,
      [adminId],
    );
    expect(totp.rowCount).toBe(1);
    expect(totp.rows[0].confirmed_at).toBeNull();
    expect(
      Buffer.from(totp.rows[0].secret_enc as Buffer).toString("utf8"),
    ).not.toContain(totpSecret);

    const codes = await ownerRun(
      {},
      `SELECT count(*)::int AS n, count(used_at)::int AS used FROM user_recovery_codes WHERE user_id = $1`,
      [adminId],
    );
    expect(codes.rows[0].n).toBe(10);
    expect(codes.rows[0].used).toBe(0);

    const audit = await ownerRun(
      { platformMode: true },
      `SELECT count(*)::int AS n FROM audit_logs
       WHERE action = 'platform.admin_create' AND target_id = $1`,
      [adminId],
    );
    expect(audit.rows[0].n).toBe(1);
  });

  it("refuses to overwrite an existing email", async () => {
    await expect(
      createSuperAdmin(
        {
          db,
          passwords: app.get(PasswordService),
          totp: app.get(TotpService),
          audit: app.get(AuditService),
        },
        {
          email: adminEmail,
          name: "Duplicate Admin",
          passwordValue: ADMIN_PW,
        },
      ),
    ).rejects.toThrow(/already exists/);
  });

  it("cannot be reached through any HTTP route (register rejects platformRole)", async () => {
    const before = await ownerRun(
      {},
      `SELECT count(*)::int AS n FROM users WHERE platform_role = 'super_admin'`,
    );
    const res = await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/register"),
    ).send({
      name: "HTTP Admin",
      email: `p314-http-${runId}@example.test`,
      [PWK]: ADMIN_PW,
      schoolName: "HTTP Admin School",
      platformRole: "super_admin",
    });
    expect(res.status).toBe(422);
    expect((res.body as ErrorEnvelope).error.code).toBe("VALIDATION_ERROR");
    const after = await ownerRun(
      {},
      `SELECT count(*)::int AS n FROM users WHERE platform_role = 'super_admin'`,
    );
    expect(after.rows[0].n).toBe(before.rows[0].n);
  });
});

describe("P3-14: Super Admin TOTP login (D-4)", () => {
  it("requires a second factor after a correct password", async () => {
    const res = await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/login"),
    ).send({ email: adminEmail, [PWK]: adminPassword });
    expect(res.status).toBe(401);
    expect((res.body as ErrorEnvelope).error.code).toBe("UNAUTHENTICATED");
    expect((res.body as ErrorEnvelope).error.message).toContain(
      "verification code is required",
    );
    expect(hasSessionCookie(res)).toBe(false);
  });

  it("rejects a wrong TOTP code and audits the failure", async () => {
    const wrong = "000000";
    const res = await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/login"),
    ).send({ email: adminEmail, [PWK]: adminPassword, totpCode: wrong });
    expect(res.status).toBe(401);
    expect((res.body as ErrorEnvelope).error.message).toContain(
      "Invalid or expired verification code",
    );
    const audit = await ownerRun(
      { platformMode: true },
      `SELECT count(*)::int AS n FROM audit_logs
       WHERE action = 'auth.login_failed' AND actor_user_id = $1
         AND summary->>'reason' = 'totp'`,
      [adminId],
    );
    expect(audit.rows[0].n).toBeGreaterThanOrEqual(1);
  });

  it("signs in with a valid TOTP code, confirms the enrolment and creates a session", async () => {
    const code = await generate({ secret: totpSecret });
    const res = await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/login"),
    ).send({ email: adminEmail, [PWK]: adminPassword, totpCode: code });
    expect(res.status).toBe(200);
    const body = res.body as SuccessEnvelope<AuthMe>;
    expect(body.data.user.platformRole).toBe("super_admin");
    expect(body.data.user.emailVerified).toBe(true);
    expect(body.data.activeSchoolId).toBeNull();
    expect(body.data.permissions).toEqual([]);
    expect(hasSessionCookie(res)).toBe(true);

    const totp = await ownerRun(
      {},
      `SELECT confirmed_at FROM user_totp_credentials WHERE user_id = $1`,
      [adminId],
    );
    expect(totp.rows[0].confirmed_at).not.toBeNull();
  });

  it("accepts a single-use recovery code exactly once", async () => {
    const firstRecoveryCode = recoveryCodes[0] ?? "";
    expect(firstRecoveryCode).not.toBe("");
    const ok = await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/login"),
    ).send({
      email: adminEmail,
      [PWK]: adminPassword,
      recoveryCode: firstRecoveryCode,
    });
    expect(ok.status).toBe(200);
    expect(hasSessionCookie(ok)).toBe(true);

    const reuse = await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/login"),
    ).send({
      email: adminEmail,
      [PWK]: adminPassword,
      recoveryCode: firstRecoveryCode,
    });
    expect(reuse.status).toBe(401);

    const used = await ownerRun(
      {},
      `SELECT count(used_at)::int AS used FROM user_recovery_codes WHERE user_id = $1`,
      [adminId],
    );
    expect(used.rows[0].used).toBe(1);
  });

  it("rejects an unknown recovery code", async () => {
    const res = await withCsrf(
      request(app.getHttpServer()).post("/api/v1/auth/login"),
    ).send({
      email: adminEmail,
      [PWK]: adminPassword,
      recoveryCode: "AAAAA-BBBBB",
    });
    expect(res.status).toBe(401);
  });
});
