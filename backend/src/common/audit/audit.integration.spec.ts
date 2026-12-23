import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import {
  Body,
  Controller,
  HttpCode,
  Inject,
  Injectable,
  MiddlewareConsumer,
  Module,
  Param,
  Post,
  type NestMiddleware,
  type NestModule,
} from "@nestjs/common";
import { Test } from "@nestjs/testing";
import type { NextFunction, Request, Response } from "express";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ErrorEnvelope, SuccessEnvelope } from "@sms/contracts";
import { configureApp } from "../../bootstrap/configure-app.js";
import { testConfig } from "../../config/test-config.js";
import {
  PRISMA_CLIENT_OPTIONS,
  PrismaService,
  buildPrismaClientOptions,
} from "../../database/prisma.service.js";
import { AuditInterceptor } from "./audit.interceptor.js";
import { AuditService } from "./audit.service.js";
import { RequestContextModule } from "../context/context.module.js";
import { RequestContextService } from "../context/request-context.service.js";
import { Audit } from "../decorators/audit.decorator.js";
import { AppError } from "../errors/app-error.js";
import { requestIdMiddleware } from "../http/request-id.js";

// P2-09 integration: AuditService.record() + @Audit interceptor against real
// PostgreSQL with forced RLS, through the runtime role sms_app. Needs
// DATABASE_URL (sms_owner fixtures) and SMS_APP_DATABASE_URL (sms_app) on the
// same migrated throwaway database.

const here = import.meta.dirname ?? new URL(".", import.meta.url).pathname;
const envPath = `${here}/../../../../.env`;
if (existsSync(envPath)) process.loadEnvFile(envPath);

const ownerUrl = process.env.DATABASE_URL;
const appUrl = process.env.SMS_APP_DATABASE_URL;
if (!ownerUrl || !appUrl) {
  throw new Error(
    "DATABASE_URL (sms_owner) and SMS_APP_DATABASE_URL (sms_app) must be set for the audit integration tests",
  );
}

const ownerPool = new pg.Pool({ connectionString: ownerUrl });
const runId = randomUUID().slice(0, 8);
const TARGET_ID = "01900000-0000-7000-8000-000000000001";
const PARAM_ID = "01900000-0000-7000-8000-000000000002";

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

const fx = { schoolA: "", userA: "" };

@Injectable()
class TestContextMiddleware implements NestMiddleware {
  constructor(
    @Inject(RequestContextService) private readonly ctx: RequestContextService,
  ) {}

  use(req: Request, _res: Response, next: NextFunction): void {
    const school = req.headers["x-test-school"];
    const user = req.headers["x-test-user"];
    if (typeof school === "string" && typeof user === "string") {
      this.ctx.setUser({ userId: user, role: "school_admin" });
      this.ctx.setTenant({ schoolId: school });
    }
    next();
  }
}

@Controller("audit-probe")
class AuditProbeController {
  constructor(@Inject(AuditService) private readonly audit: AuditService) {}

  @Post("students")
  @HttpCode(201)
  @Audit({ action: "student.create", targetType: "student" })
  create(@Body() body: Record<string, unknown>): {
    id: string;
    name?: unknown;
  } {
    return { id: TARGET_ID, name: body.name };
  }

  @Post("students/:id/void")
  @HttpCode(200)
  @Audit({ action: "student.void", targetType: "student" })
  voidStudent(@Param("id") id: string): { ok: boolean; id: string } {
    return { ok: true, id };
  }

  @Post("boom")
  @Audit({ action: "student.fail", targetType: "student" })
  boom(): never {
    throw new AppError("CONFLICT", "Handler failed.");
  }

  @Post("plain")
  @HttpCode(200)
  plain(): { ok: boolean } {
    return { ok: true };
  }

  @Post("login-failed")
  @HttpCode(200)
  async loginFailed(): Promise<{ ok: boolean }> {
    // Explicit service call for a pre-session / platform event.
    await this.audit.record({
      action: "auth.login_failed",
      actorRole: "anonymous",
    });
    return { ok: true };
  }
}

@Module({
  imports: [RequestContextModule],
  controllers: [AuditProbeController],
  providers: [
    {
      provide: PRISMA_CLIENT_OPTIONS,
      useValue: buildPrismaClientOptions({ DATABASE_URL: appUrl }),
    },
    PrismaService,
    AuditService,
    AuditInterceptor,
    TestContextMiddleware,
  ],
})
class AuditProbeModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(TestContextMiddleware).forRoutes("*");
  }
}

describe("P2-09: audit service + @Audit interceptor (sms_app, forced RLS)", () => {
  let baseUrl: string;
  let close: () => Promise<void>;
  let service: PrismaService;

  beforeAll(async () => {
    const mkUser = async (label: string): Promise<string> => {
      const result = await ownerRun(
        {},
        `INSERT INTO users (email, name) VALUES ($1, 'P209 User') RETURNING id`,
        [`p209-${label}-${runId}@example.com`],
      );
      return result.rows[0].id as string;
    };
    fx.userA = await mkUser("a");
    fx.schoolA = randomUUID();
    await ownerRun(
      { schoolId: fx.schoolA, userId: fx.userA },
      `INSERT INTO schools (id, name, slug, created_by) VALUES ($1, 'P209 School', $2, $3)`,
      [fx.schoolA, `p209-${runId}`, fx.userA],
    );

    const moduleRef = await Test.createTestingModule({
      imports: [AuditProbeModule],
    }).compile();
    service = moduleRef.get(PrismaService);
    const app = moduleRef.createNestApplication();
    app.use(requestIdMiddleware);
    configureApp(app, testConfig({ DATABASE_URL: appUrl }));
    await app.listen(0);
    baseUrl = `http://127.0.0.1:${new URL(await app.getUrl()).port}`;
    close = () => app.close();
  });

  afterAll(async () => {
    await close();
    await service.$disconnect();
    await ownerPool.end();
  });

  function tenantHeaders() {
    return {
      "content-type": "application/json",
      "x-test-school": fx.schoolA,
      "x-test-user": fx.userA,
    };
  }

  it("writes an audit row with context and a PII-free summary after a successful handler", async () => {
    const email = `student-${runId}@example.test`;
    const res = await fetch(`${baseUrl}/api/v1/audit-probe/students`, {
      method: "POST",
      headers: tenantHeaders(),
      body: JSON.stringify({
        name: "Rahim Uddin",
        email,
        phone: "01700000000",
        password: "test-secret-508",
        otp: "test-secret-509",
        token: "test-secret-510",
      }),
    });
    expect(res.status).toBe(201);
    const requestId = res.headers.get("x-request-id");
    const body = (await res.json()) as SuccessEnvelope<{ id: string }>;
    expect(body.data.id).toBe(TARGET_ID);

    const rows = await ownerRun(
      { schoolId: fx.schoolA, userId: fx.userA },
      `SELECT school_id, actor_user_id, actor_role, action, target_type, target_id,
              summary, ip, request_id
       FROM audit_logs
       WHERE school_id = $1 AND action = 'student.create'
       ORDER BY created_at DESC LIMIT 1`,
      [fx.schoolA],
    );
    expect(rows.rowCount).toBe(1);
    const row = rows.rows[0];
    expect(row.school_id).toBe(fx.schoolA);
    expect(row.actor_user_id).toBe(fx.userA);
    expect(row.actor_role).toBe("school_admin");
    expect(row.target_type).toBe("student");
    expect(row.target_id).toBe(TARGET_ID);
    expect(row.request_id).toBe(requestId);
    expect(row.ip).not.toBeNull();
    expect(row.summary).toEqual({
      fields: ["email", "name", "otp", "password", "phone", "token"],
    });
    const summaryJson = JSON.stringify(row.summary);
    for (const value of [
      "Rahim Uddin",
      email,
      "01700000000",
      "test-secret-508",
      "test-secret-509",
      "test-secret-510",
    ]) {
      expect(summaryJson).not.toContain(value);
    }
  });

  it("uses the :id route parameter as target id when the result has none", async () => {
    const res = await fetch(
      `${baseUrl}/api/v1/audit-probe/students/${PARAM_ID}/void`,
      { method: "POST", headers: tenantHeaders() },
    );
    expect(res.status).toBe(200);
    const rows = await ownerRun(
      { schoolId: fx.schoolA, userId: fx.userA },
      `SELECT target_id, target_type FROM audit_logs
       WHERE school_id = $1 AND action = 'student.void'
       ORDER BY created_at DESC LIMIT 1`,
      [fx.schoolA],
    );
    expect(rows.rowCount).toBe(1);
    expect(rows.rows[0].target_id).toBe(PARAM_ID);
    expect(rows.rows[0].target_type).toBe("student");
  });

  it("does not record an audit row when the handler throws", async () => {
    const res = await fetch(`${baseUrl}/api/v1/audit-probe/boom`, {
      method: "POST",
      headers: tenantHeaders(),
    });
    expect(res.status).toBe(409);
    expect(((await res.json()) as ErrorEnvelope).error.code).toBe("CONFLICT");
    const rows = await ownerRun(
      { schoolId: fx.schoolA, userId: fx.userA },
      `SELECT count(*)::int AS n FROM audit_logs WHERE school_id = $1 AND action = 'student.fail'`,
      [fx.schoolA],
    );
    expect(rows.rows[0].n).toBe(0);
  });

  it("ignores handlers without @Audit()", async () => {
    const before = await ownerRun(
      { schoolId: fx.schoolA, userId: fx.userA },
      `SELECT count(*)::int AS n FROM audit_logs WHERE school_id = $1`,
      [fx.schoolA],
    );
    const res = await fetch(`${baseUrl}/api/v1/audit-probe/plain`, {
      method: "POST",
      headers: tenantHeaders(),
    });
    expect(res.status).toBe(200);
    const after = await ownerRun(
      { schoolId: fx.schoolA, userId: fx.userA },
      `SELECT count(*)::int AS n FROM audit_logs WHERE school_id = $1`,
      [fx.schoolA],
    );
    expect(after.rows[0].n).toBe(before.rows[0].n);
  });

  it("records platform events (school_id NULL) written via AuditService.record()", async () => {
    const res = await fetch(`${baseUrl}/api/v1/audit-probe/login-failed`, {
      method: "POST",
    });
    expect(res.status).toBe(200);
    const requestId = res.headers.get("x-request-id");
    const rows = await ownerRun(
      { platformMode: true },
      `SELECT school_id, actor_user_id, actor_role, request_id
       FROM audit_logs
       WHERE action = 'auth.login_failed' AND request_id = $1
       ORDER BY created_at DESC LIMIT 1`,
      [requestId],
    );
    expect(rows.rowCount).toBe(1);
    expect(rows.rows[0].school_id).toBeNull();
    expect(rows.rows[0].actor_user_id).toBeNull();
    expect(rows.rows[0].actor_role).toBe("anonymous");
  });
});
