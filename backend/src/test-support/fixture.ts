import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import pg from "pg";
import request from "supertest";
import type { CsrfToken, ErrorEnvelope, SuccessEnvelope } from "@sms/contracts";
import { AppModule } from "../app.module.js";
import { configureApp } from "../bootstrap/configure-app.js";
import { requestIdMiddleware } from "../common/http/request-id.js";
import { APP_CONFIG } from "../config/env.schema.js";
import { TEST_ENV, testConfig } from "../config/test-config.js";
import {
  PRISMA_CLIENT_OPTIONS,
  buildPrismaClientOptions,
} from "../database/prisma.service.js";
import { MAIL_TRANSPORT } from "../modules/mail/mail.service.js";

/**
 * Shared HTTP + database fixture for the P5 integration suites (schools,
 * tenant guard, users, invitations). Runs the real AppModule pipeline against
 * PostgreSQL: owner connection for fixtures, sms_app (RLS) for the app.
 */

const repoRoot = new URL("../../..", import.meta.url).pathname;
const envPath = `${repoRoot}/.env`;
if (existsSync(envPath)) process.loadEnvFile(envPath);

export interface SentMail {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
}

export interface TenantCtxInput {
  readonly schoolId?: string;
  readonly userId?: string;
  readonly platformMode?: boolean;
}

export interface RegisteredUser {
  readonly email: string;
  readonly userId: string;
  readonly schoolId: string;
  readonly sid: string;
  readonly password: string;
}

export const PASSWORD = ["p5", "flow", "passphrase"].join("-");

export const P5_PASSWORD = ["p5", "flow", "passphrase"].join("-");

export class P5Fixture {
  readonly runId = randomUUID().slice(0, 8);
  readonly sent: SentMail[] = [];
  app!: INestApplication;
  close!: () => Promise<void>;
  ownerPool!: pg.Pool;
  csrfValue = "";
  csrfCookie = "";
  private ipCounter = 0;

  async start(): Promise<void> {
    const ownerUrl = process.env.DATABASE_URL;
    const appUrl = process.env.SMS_APP_DATABASE_URL;
    if (!ownerUrl || !appUrl) {
      throw new Error(
        "DATABASE_URL (sms_owner) and SMS_APP_DATABASE_URL (sms_app) must be set for integration tests",
      );
    }
    this.ownerPool = new pg.Pool({ connectionString: ownerUrl });
    for (const [key, value] of Object.entries(TEST_ENV)) {
      process.env[key] = value;
    }
    // P6-02: the storage driver requires its private directory to exist.
    const storageDir = TEST_ENV.STORAGE_LOCAL_DIR;
    if (storageDir !== undefined) mkdirSync(storageDir, { recursive: true });
    const config = testConfig({
      DATABASE_URL: appUrl,
      LOG_LEVEL: "silent",
      TRUST_PROXY: "1",
    });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(APP_CONFIG)
      .useValue(config)
      .overrideProvider(PRISMA_CLIENT_OPTIONS)
      .useValue(buildPrismaClientOptions({ DATABASE_URL: appUrl }))
      .overrideProvider(MAIL_TRANSPORT)
      .useValue({
        sendMail: (message: SentMail): Promise<{ messageId: string }> => {
          this.sent.push(message);
          return Promise.resolve({ messageId: `test-${this.sent.length}` });
        },
      })
      .compile();
    const nestApp = moduleRef.createNestApplication();
    nestApp.use(requestIdMiddleware);
    configureApp(nestApp, config);
    await nestApp.init();
    this.app = nestApp;
    this.close = () => nestApp.close();

    const csrfRes = await request(this.app.getHttpServer()).get(
      "/api/v1/auth/csrf",
    );
    this.csrfValue = (
      csrfRes.body as SuccessEnvelope<CsrfToken>
    ).data.csrfToken;
    this.csrfCookie = this.csrfValue;
  }

  async stop(): Promise<void> {
    await this.close();
    await this.ownerPool.end();
  }

  nextIp(): string {
    this.ipCounter += 1;
    return `10.77.${Math.floor(this.ipCounter / 200)}.${(this.ipCounter % 200) + 1}`;
  }

  async ownerRun(
    ctx: TenantCtxInput,
    text: string,
    values: unknown[] = [],
  ): Promise<pg.QueryResult> {
    const client = await this.ownerPool.connect();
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

  withCsrf(req: request.Test): request.Test {
    return req
      .set("Cookie", `sms_csrf=${this.csrfCookie}`)
      .set("X-CSRF-Token", this.csrfValue)
      .set("X-Forwarded-For", this.nextIp());
  }

  authed(req: request.Test, sid: string): request.Test {
    return req
      .set("Cookie", `sms_csrf=${this.csrfCookie}; sms_sid=${sid}`)
      .set("X-Forwarded-For", this.nextIp());
  }

  postWithCsrf(sid: string, path: string, body: unknown): request.Test {
    return request(this.app.getHttpServer())
      .post(path)
      .set("Cookie", `sms_csrf=${this.csrfCookie}; sms_sid=${sid}`)
      .set("X-CSRF-Token", this.csrfValue)
      .set("X-Forwarded-For", this.nextIp())
      .send(body as object);
  }

  sendWithCsrf(
    method: "patch" | "delete" | "put",
    sid: string,
    path: string,
    body?: unknown,
  ): request.Test {
    const http = request(this.app.getHttpServer());
    const req = http[method](path)
      .set("Cookie", `sms_csrf=${this.csrfCookie}; sms_sid=${sid}`)
      .set("X-CSRF-Token", this.csrfValue)
      .set("X-Forwarded-For", this.nextIp());
    return body === undefined ? req : req.send(body as object);
  }

  sidFrom(res: request.Response): string {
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

  /** Registers + verifies a fresh school admin via the real API. */
  async registerAdmin(
    label: string,
    options: { readonly email?: string; readonly password?: string } = {},
  ): Promise<RegisteredUser> {
    const email = options.email ?? `p5-${label}-${this.runId}@example.test`;
    const password = options.password ?? PASSWORD;
    this.sent.length = 0;
    const reg = await this.withCsrf(
      request(this.app.getHttpServer()).post("/api/v1/auth/register"),
    ).send({
      name: `P5 ${label}`,
      email,
      password,
      schoolName: `P5 ${label} School`,
    });
    if (reg.status !== 201) {
      throw new Error(
        `register failed: ${reg.status} ${JSON.stringify(reg.body)}`,
      );
    }
    const code = /\b(\d{6})\b/.exec(this.sent[0]?.text ?? "")?.[1] ?? "";
    const verify = await this.withCsrf(
      request(this.app.getHttpServer()).post("/api/v1/auth/verify-email"),
    ).send({ email, code });
    if (verify.status !== 200) {
      throw new Error(
        `verify failed: ${verify.status} ${JSON.stringify(verify.body)}`,
      );
    }
    const rows = await this.ownerRun(
      { platformMode: true },
      `SELECT u.id AS user_id, s.id AS school_id
       FROM users u JOIN schools s ON s.created_by = u.id
       WHERE u.email = $1`,
      [email],
    );
    const row = rows.rows[0] as
      { user_id: string; school_id: string } | undefined;
    if (row === undefined) throw new Error("registered user not found");
    return {
      email,
      userId: row.user_id,
      schoolId: row.school_id,
      sid: this.sidFrom(verify),
      password,
    };
  }

  /** Registers + verifies a second account (without a school of its own). */
  async registerPlainUser(
    label: string,
    options: { readonly email?: string; readonly password?: string } = {},
  ): Promise<{ email: string; userId: string; sid: string; password: string }> {
    const email =
      options.email ?? `p5-user-${label}-${this.runId}@example.test`;
    const password = options.password ?? PASSWORD;
    this.sent.length = 0;
    await this.withCsrf(
      request(this.app.getHttpServer()).post("/api/v1/auth/register"),
    ).send({
      name: `P5 User ${label}`,
      email,
      password,
      schoolName: `P5 Own ${label} School`,
    });
    const code = /\b(\d{6})\b/.exec(this.sent[0]?.text ?? "")?.[1] ?? "";
    const verify = await this.withCsrf(
      request(this.app.getHttpServer()).post("/api/v1/auth/verify-email"),
    ).send({ email, code });
    if (verify.status !== 200) {
      throw new Error(`verify failed: ${verify.status}`);
    }
    const rows = await this.ownerRun(
      { platformMode: true },
      `SELECT id FROM users WHERE email = $1`,
      [email],
    );
    return {
      email,
      userId: rows.rows[0].id as string,
      sid: this.sidFrom(verify),
      password,
    };
  }

  async loginAs(email: string, password: string): Promise<string> {
    const res = await this.withCsrf(
      request(this.app.getHttpServer()).post("/api/v1/auth/login"),
    ).send({ email, password });
    if (res.status !== 200) {
      throw new Error(
        `login failed: ${res.status} ${JSON.stringify(res.body)}`,
      );
    }
    return this.sidFrom(res);
  }

  errorCode(body: unknown): string | undefined {
    return (body as ErrorEnvelope).error?.code;
  }
}
