import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { Controller, Get, HttpCode, Post } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import pg from "pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CsrfToken, ErrorEnvelope } from "@sms/contracts";
import { configureApp } from "../../../bootstrap/configure-app.js";
import { APP_CONFIG } from "../../../config/env.schema.js";
import { TEST_ENV, testConfig } from "../../../config/test-config.js";
import { RequestContextModule } from "../../../common/context/context.module.js";
import {
  CurrentUser,
  type CurrentUserData,
} from "../../../common/decorators/current-user.decorator.js";
import { AllowUnverified } from "../../../common/decorators/allow-unverified.decorator.js";
import { Authenticated } from "../../../common/decorators/authenticated.decorator.js";
import { Public } from "../../../common/decorators/public.decorator.js";
import { RequirePermission } from "../../../common/decorators/require-permission.decorator.js";
import { SkipTenant } from "../../../common/decorators/skip-tenant.decorator.js";
import { requestIdMiddleware } from "../../../common/http/request-id.js";
import {
  PRISMA_CLIENT_OPTIONS,
  PrismaService,
  buildPrismaClientOptions,
} from "../../../database/prisma.service.js";
import { AppModule } from "../../../app.module.js";
import { SESSION_COOKIE_DEV } from "../session/session-cookie.js";
import { SessionService } from "../session/session.service.js";

// P3-06 integration: SessionGuard, CsrfGuard, VerifiedEmailGuard,
// PermissionGuard and GET /auth/csrf through the real HTTP pipeline.
// Needs DATABASE_URL (sms_owner fixtures) + SMS_APP_DATABASE_URL (sms_app).

const here = import.meta.dirname ?? new URL(".", import.meta.url).pathname;
const envPath = `${here}/../../../../../.env`;
if (existsSync(envPath)) process.loadEnvFile(envPath);

const ownerUrl = process.env.DATABASE_URL;
const appUrl = process.env.SMS_APP_DATABASE_URL;
if (!ownerUrl || !appUrl) {
  throw new Error(
    "DATABASE_URL (sms_owner) and SMS_APP_DATABASE_URL (sms_app) must be set for the guard integration tests",
  );
}

const OWNER_URL: string = ownerUrl;
const APP_URL: string = appUrl;
const ownerPool = new pg.Pool({ connectionString: OWNER_URL });
const runId = randomUUID().slice(0, 8);

async function ownerRun(
  ctx: { schoolId?: string; userId?: string },
  text: string,
  values: unknown[] = [],
): Promise<pg.QueryResult> {
  const client = await ownerPool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `SELECT set_config('app.current_school_id', $1, true),
              set_config('app.current_user_id', $2, true)`,
      [ctx.schoolId ?? "", ctx.userId ?? ""],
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

@Controller("guard-probe")
class GuardProbeController {
  @Public()
  @Get("open")
  open(): { ok: true } {
    return { ok: true };
  }

  @Public()
  @Post("open")
  @HttpCode(200)
  openPost(): { ok: true } {
    return { ok: true };
  }

  @Authenticated()
  @SkipTenant()
  @Get("session")
  session(@CurrentUser() user: CurrentUserData): { userId?: string } {
    return { userId: user.userId };
  }

  @Authenticated()
  @SkipTenant()
  @Post("verified")
  @HttpCode(200)
  verified(): { ok: true } {
    return { ok: true };
  }

  @Authenticated()
  @AllowUnverified()
  @SkipTenant()
  @Post("unverified-ok")
  @HttpCode(200)
  unverifiedOk(): { ok: true } {
    return { ok: true };
  }

  @Authenticated()
  @RequirePermission("users.manage")
  @Get("perm")
  perm(): { ok: true } {
    return { ok: true };
  }
}

interface Fixtures {
  adminId: string;
  teacherId: string;
  plainId: string;
  schoolId: string;
  otherSchoolId: string;
}

const fx: Fixtures = {
  adminId: "",
  teacherId: "",
  plainId: "",
  schoolId: "",
  otherSchoolId: "",
};

let app: Awaited<ReturnType<typeof buildApp>>["app"];
let close: () => Promise<void>;
let sessions: SessionService;
let db: PrismaService;
let csrfCookieValue = "";

async function buildApp(): Promise<{
  app: import("@nestjs/common").INestApplication;
  close: () => Promise<void>;
}> {
  const config = testConfig({
    DATABASE_URL: APP_URL,
    LOG_LEVEL: "silent",
    TRUST_PROXY: "1",
  });
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule, RequestContextModule],
    controllers: [GuardProbeController],
  })
    .overrideProvider(APP_CONFIG)
    .useValue(config)
    .overrideProvider(PRISMA_CLIENT_OPTIONS)
    .useValue(buildPrismaClientOptions({ DATABASE_URL: APP_URL }))
    .compile();
  const nestApp = moduleRef.createNestApplication();
  nestApp.use(requestIdMiddleware);
  configureApp(nestApp, config);
  await nestApp.init();
  return { app: nestApp, close: () => nestApp.close() };
}

beforeAll(async () => {
  for (const [key, value] of Object.entries(TEST_ENV)) {
    process.env[key] = value;
  }
  const mkUser = async (label: string, verified: boolean): Promise<string> => {
    const result = await ownerRun(
      {},
      `INSERT INTO users (email, name, email_verified_at)
       VALUES ($1, $2, ${verified ? "now()" : "NULL"}) RETURNING id`,
      [`p306-${label}-${runId}@example.test`, `P306 ${label}`],
    );
    return result.rows[0].id as string;
  };
  fx.adminId = await mkUser("admin", true);
  fx.teacherId = await mkUser("teacher", true);
  fx.plainId = await mkUser("plain", false);
  fx.schoolId = randomUUID();
  fx.otherSchoolId = randomUUID();
  for (const [schoolId, ownerId, label] of [
    [fx.schoolId, fx.adminId, "main"],
    [fx.otherSchoolId, fx.adminId, "other"],
  ] as const) {
    await ownerRun(
      { schoolId, userId: ownerId },
      `INSERT INTO schools (id, name, slug, created_by, status)
       VALUES ($1, $2, $3, $4, 'active')`,
      [schoolId, `P306 ${label}`, `p306-${label}-${runId}`, ownerId],
    );
  }
  for (const [schoolId, userId, role] of [
    [fx.schoolId, fx.adminId, "school_admin"],
    [fx.schoolId, fx.teacherId, "teacher"],
  ] as const) {
    await ownerRun(
      { schoolId, userId },
      `INSERT INTO school_memberships (school_id, user_id, role)
       VALUES ($1, $2, $3)`,
      [schoolId, userId, role],
    );
  }

  const built = await buildApp();
  app = built.app;
  close = built.close;
  sessions = app.get(SessionService);
  db = app.get(PrismaService);
});

afterAll(async () => {
  await close();
  await ownerPool.end();
});

function csrfHeader(): Record<string, string> {
  return {
    "X-CSRF-Token": csrfCookieValue,
    Cookie: `sms_csrf=${csrfCookieValue}`,
  };
}

function withSession(sessionTokenValue: string, extraCookie?: string): string {
  const cookies = [`${SESSION_COOKIE_DEV}=${sessionTokenValue}`];
  if (extraCookie !== undefined) cookies.push(extraCookie);
  return cookies.join("; ");
}

describe("P3-06: GET /auth/csrf", () => {
  it("issues a CSRF cookie/value without mutating server state", async () => {
    const before = await db.authSession.count();
    const first = await request(app.getHttpServer()).get("/api/v1/auth/csrf");
    expect(first.status).toBe(200);
    const body = first.body as { data: CsrfToken };
    csrfCookieValue = body.data.csrfToken;
    expect(csrfCookieValue).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const setCookie =
      (first.headers["set-cookie"] as unknown as string[]) ?? [];
    expect(
      setCookie.some((c) => c.startsWith(`sms_csrf=${csrfCookieValue}`)),
    ).toBe(true);
    expect(setCookie.some((c) => c.toLowerCase().includes("httponly"))).toBe(
      false,
    );
    expect(setCookie.some((c) => c.includes("SameSite=Lax"))).toBe(true);
    expect(await db.authSession.count()).toBe(before);

    // Second call with the cookie returns the same value (GET never mutates).
    const second = await request(app.getHttpServer())
      .get("/api/v1/auth/csrf")
      .set("Cookie", `sms_csrf=${csrfCookieValue}`);
    expect(second.status).toBe(200);
    expect((second.body as { data: CsrfToken }).data.csrfToken).toBe(
      csrfCookieValue,
    );
    const secondCookies =
      (second.headers["set-cookie"] as unknown as string[]) ?? [];
    expect(secondCookies.some((c) => c.startsWith("sms_csrf="))).toBe(false);
    expect(await db.authSession.count()).toBe(before);
  });
});

describe("P3-06: CsrfGuard", () => {
  it("rejects state-changing requests without a valid double-submit token", async () => {
    const missing = await request(app.getHttpServer()).post(
      "/api/v1/guard-probe/open",
    );
    expect(missing.status).toBe(403);
    expect((missing.body as ErrorEnvelope).error.code).toBe("FORBIDDEN");

    const headerOnly = await request(app.getHttpServer())
      .post("/api/v1/guard-probe/open")
      .set("X-CSRF-Token", csrfCookieValue);
    expect(headerOnly.status).toBe(403);

    const mismatch = await request(app.getHttpServer())
      .post("/api/v1/guard-probe/open")
      .set("X-CSRF-Token", csrfCookieValue)
      .set("Cookie", "sms_csrf=another-value-that-is-long-enough");
    expect(mismatch.status).toBe(403);
  });

  it("accepts matching cookie+header and rejects a disallowed Origin", async () => {
    const ok = await request(app.getHttpServer())
      .post("/api/v1/guard-probe/open")
      .set(csrfHeader());
    expect(ok.status).toBe(200);

    const evil = await request(app.getHttpServer())
      .post("/api/v1/guard-probe/open")
      .set(csrfHeader())
      .set("Origin", "http://evil.test");
    expect(evil.status).toBe(403);
    expect((evil.body as ErrorEnvelope).error.code).toBe("FORBIDDEN");

    const allowed = await request(app.getHttpServer())
      .post("/api/v1/guard-probe/open")
      .set(csrfHeader())
      .set("Origin", "http://localhost:3000");
    expect(allowed.status).toBe(200);
  });

  it("allows GET without CSRF (safe methods)", async () => {
    const res = await request(app.getHttpServer()).get(
      "/api/v1/guard-probe/open",
    );
    expect(res.status).toBe(200);
  });
});

describe("P3-06: SessionGuard, VerifiedEmailGuard, PermissionGuard", () => {
  it("returns 401 UNAUTHENTICATED without a valid session", async () => {
    const none = await request(app.getHttpServer()).get(
      "/api/v1/guard-probe/session",
    );
    expect(none.status).toBe(401);
    expect((none.body as ErrorEnvelope).error.code).toBe("UNAUTHENTICATED");

    const bogus = await request(app.getHttpServer())
      .get("/api/v1/guard-probe/session")
      .set("Cookie", withSession("not-a-real-session"));
    expect(bogus.status).toBe(401);
  });

  it("accepts a valid session and exposes the current user", async () => {
    const created = await sessions.create({
      userId: fx.adminId,
      csrfToken: csrfCookieValue,
    });
    const res = await request(app.getHttpServer())
      .get("/api/v1/guard-probe/session")
      .set("Cookie", withSession(created.token));
    expect(res.status).toBe(200);
    expect((res.body as { data: { userId: string } }).data.userId).toBe(
      fx.adminId,
    );

    // Revoked session no longer works.
    await sessions.revokeSession(created.session.id, "logout");
    const revoked = await request(app.getHttpServer())
      .get("/api/v1/guard-probe/session")
      .set("Cookie", withSession(created.token));
    expect(revoked.status).toBe(401);
  });

  it("blocks unverified users on normal routes but allows @AllowUnverified routes", async () => {
    const created = await sessions.create({
      userId: fx.plainId,
      csrfToken: csrfCookieValue,
    });
    const cookie = withSession(created.token, `sms_csrf=${csrfCookieValue}`);

    const blocked = await request(app.getHttpServer())
      .post("/api/v1/guard-probe/verified")
      .set("X-CSRF-Token", csrfCookieValue)
      .set("Cookie", cookie);
    expect(blocked.status).toBe(403);
    expect((blocked.body as ErrorEnvelope).error.code).toBe(
      "EMAIL_NOT_VERIFIED",
    );
    expect((blocked.body as ErrorEnvelope).meta.requestId).toBe(
      blocked.headers["x-request-id"],
    );

    const allowed = await request(app.getHttpServer())
      .post("/api/v1/guard-probe/unverified-ok")
      .set("X-CSRF-Token", csrfCookieValue)
      .set("Cookie", cookie);
    expect(allowed.status).toBe(200);
  });

  it("enforces permission keys from the active school membership role", async () => {
    const adminSession = await sessions.create({
      userId: fx.adminId,
      activeSchoolId: fx.schoolId,
      csrfToken: csrfCookieValue,
    });
    const adminRes = await request(app.getHttpServer())
      .get("/api/v1/guard-probe/perm")
      .set("Cookie", withSession(adminSession.token));
    expect(adminRes.status).toBe(200);

    const teacherSession = await sessions.create({
      userId: fx.teacherId,
      activeSchoolId: fx.schoolId,
      csrfToken: csrfCookieValue,
    });
    const teacherRes = await request(app.getHttpServer())
      .get("/api/v1/guard-probe/perm")
      .set("Cookie", withSession(teacherSession.token));
    expect(teacherRes.status).toBe(403);
    expect((teacherRes.body as ErrorEnvelope).error.code).toBe("FORBIDDEN");

    // A session without an active school cannot pass a permission check.
    const noSchool = await sessions.create({
      userId: fx.teacherId,
      csrfToken: csrfCookieValue,
    });
    const noSchoolRes = await request(app.getHttpServer())
      .get("/api/v1/guard-probe/perm")
      .set("Cookie", withSession(noSchool.token));
    expect(noSchoolRes.status).toBe(403);

    // Active school where the user has no membership → 403.
    const foreign = await sessions.create({
      userId: fx.teacherId,
      activeSchoolId: fx.otherSchoolId,
      csrfToken: csrfCookieValue,
    });
    const foreignRes = await request(app.getHttpServer())
      .get("/api/v1/guard-probe/perm")
      .set("Cookie", withSession(foreign.token));
    expect(foreignRes.status).toBe(403);
  });
});
