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
import { RequestContextModule } from "../context/context.module.js";
import { RequestContextService } from "../context/request-context.service.js";
import { Idempotent } from "../decorators/idempotent.decorator.js";
import { AppError } from "../errors/app-error.js";
import { requestIdMiddleware } from "../http/request-id.js";
import { IdempotencyInterceptor } from "./idempotency.interceptor.js";
import { IdempotencyRepository } from "./idempotency.repository.js";
import { testConfig } from "../../config/test-config.js";
import {
  PRISMA_CLIENT_OPTIONS,
  PrismaService,
  buildPrismaClientOptions,
} from "../../database/prisma.service.js";

// P2-08 integration: IdempotencyInterceptor + idempotency_keys repository
// against real PostgreSQL with forced RLS, through the runtime role sms_app.
// Needs DATABASE_URL (sms_owner fixtures) and SMS_APP_DATABASE_URL (sms_app),
// both on the same migrated throwaway database.

const here = import.meta.dirname ?? new URL(".", import.meta.url).pathname;
const envPath = `${here}/../../../../.env`;
if (existsSync(envPath)) process.loadEnvFile(envPath);

const ownerUrl = process.env.DATABASE_URL;
const appUrl = process.env.SMS_APP_DATABASE_URL;
if (!ownerUrl || !appUrl) {
  throw new Error(
    "DATABASE_URL (sms_owner) and SMS_APP_DATABASE_URL (sms_app) must be set for the idempotency integration tests",
  );
}

const ownerPool = new pg.Pool({ connectionString: ownerUrl });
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

const fx = { schoolA: "", userA: "", schoolB: "", userB: "" };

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

@Injectable()
class ProbeState {
  calls = 0;
  slowCalls = 0;
  failNext = false;
}

@Controller("idem-probe")
class IdemProbeController {
  constructor(@Inject(ProbeState) private readonly state: ProbeState) {}

  @Post("create")
  @HttpCode(200)
  @Idempotent()
  create(@Body() body: { amount?: string }): {
    seq: number;
    amount: string | null;
  } {
    this.state.calls += 1;
    return { seq: this.state.calls, amount: body.amount ?? null };
  }

  @Post("slow")
  @HttpCode(200)
  @Idempotent()
  async slow(): Promise<{ seq: number }> {
    this.state.slowCalls += 1;
    const seq = this.state.slowCalls;
    await new Promise((resolve) => setTimeout(resolve, 120));
    return { seq };
  }

  @Post("fail-once")
  @HttpCode(200)
  @Idempotent()
  failOnce(): { ok: true } {
    this.state.calls += 1;
    if (this.state.failNext) {
      this.state.failNext = false;
      throw new AppError("CONFLICT", "Temporary test failure.");
    }
    return { ok: true };
  }

  @Post("plain")
  @HttpCode(200)
  plain(): { ok: true } {
    return { ok: true };
  }
}

@Module({
  imports: [RequestContextModule],
  controllers: [IdemProbeController],
  providers: [
    {
      provide: PRISMA_CLIENT_OPTIONS,
      useValue: buildPrismaClientOptions({ DATABASE_URL: appUrl }),
    },
    PrismaService,
    IdempotencyRepository,
    IdempotencyInterceptor,
    ProbeState,
    TestContextMiddleware,
  ],
})
class IdemProbeModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(TestContextMiddleware).forRoutes("*");
  }
}

describe("P2-08: idempotency interceptor (sms_app, forced RLS)", () => {
  let baseUrl: string;
  let close: () => Promise<void>;
  let service: PrismaService;
  let state: ProbeState;

  beforeAll(async () => {
    const mkUser = async (label: string): Promise<string> => {
      const result = await ownerRun(
        {},
        `INSERT INTO users (email, name) VALUES ($1, 'P208 User') RETURNING id`,
        [`p208-${label}-${runId}@example.com`],
      );
      return result.rows[0].id as string;
    };
    fx.userA = await mkUser("a");
    fx.userB = await mkUser("b");
    fx.schoolA = randomUUID();
    fx.schoolB = randomUUID();
    for (const [schoolId, userId, label] of [
      [fx.schoolA, fx.userA, "a"],
      [fx.schoolB, fx.userB, "b"],
    ] as const) {
      await ownerRun(
        { schoolId, userId },
        `INSERT INTO schools (id, name, slug, created_by) VALUES ($1, $2, $3, $4)`,
        [schoolId, `P208 School ${label}`, `p208-${label}-${runId}`, userId],
      );
    }

    const moduleRef = await Test.createTestingModule({
      imports: [IdemProbeModule],
    }).compile();
    state = moduleRef.get(ProbeState);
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

  function headers(schoolId: string, userId: string, key?: string) {
    return {
      "content-type": "application/json",
      "x-test-school": schoolId,
      "x-test-user": userId,
      ...(key === undefined ? {} : { "idempotency-key": key }),
    };
  }

  it("executes once, stores the row, and replays the same key+payload with the current request id", async () => {
    const key = `idem-replay-${runId}`;
    const first = await fetch(`${baseUrl}/api/v1/idem-probe/create`, {
      method: "POST",
      headers: headers(fx.schoolA, fx.userA, key),
      body: JSON.stringify({ amount: "100.00" }),
    });
    expect(first.status).toBe(200);
    const firstBody = (await first.json()) as SuccessEnvelope<{
      seq: number;
      amount: string;
    }>;
    expect(firstBody.data).toEqual({ seq: 1, amount: "100.00" });
    expect(state.calls).toBe(1);

    // Stored row has the status code, a 32-byte hash and ~24h expiry.
    const row = await ownerRun(
      { schoolId: fx.schoolA, userId: fx.userA },
      `SELECT status_code, octet_length(request_hash) AS hash_len,
              locked_at, extract(epoch FROM (expires_at - now())) AS ttl_seconds
       FROM idempotency_keys WHERE school_id = $1 AND key = $2`,
      [fx.schoolA, key],
    );
    expect(row.rowCount).toBe(1);
    expect(row.rows[0].status_code).toBe(200);
    expect(row.rows[0].hash_len).toBe(32);
    expect(row.rows[0].locked_at).toBeNull();
    expect(Number(row.rows[0].ttl_seconds)).toBeGreaterThan(23 * 3600);

    const replay = await fetch(`${baseUrl}/api/v1/idem-probe/create`, {
      method: "POST",
      headers: headers(fx.schoolA, fx.userA, key),
      body: JSON.stringify({ amount: "100.00" }),
    });
    expect(replay.status).toBe(200);
    const replayBody = (await replay.json()) as SuccessEnvelope<{
      seq: number;
      amount: string;
    }>;
    expect(replayBody.data).toEqual(firstBody.data);
    expect(state.calls).toBe(1);
    // Envelope is outermost: the replayed body carries the NEW request id.
    expect(replayBody.meta.requestId).toBe(replay.headers.get("x-request-id"));
    expect(replayBody.meta.requestId).not.toBe(firstBody.meta.requestId);
  });

  it("rejects the same key with a different payload with 409 CONFLICT", async () => {
    const key = `idem-conflict-${runId}`;
    const first = await fetch(`${baseUrl}/api/v1/idem-probe/create`, {
      method: "POST",
      headers: headers(fx.schoolA, fx.userA, key),
      body: JSON.stringify({ amount: "10.00" }),
    });
    expect(first.status).toBe(200);

    const conflict = await fetch(`${baseUrl}/api/v1/idem-probe/create`, {
      method: "POST",
      headers: headers(fx.schoolA, fx.userA, key),
      body: JSON.stringify({ amount: "10.01" }),
    });
    expect(conflict.status).toBe(409);
    const body = (await conflict.json()) as ErrorEnvelope;
    expect(body.error.code).toBe("CONFLICT");
    // Only the first request ran the handler.
    expect(state.calls).toBe(2);
  });

  it("executes again for a new key and for a different tenant with the same key", async () => {
    const key = `idem-second-${runId}`;
    const next = await fetch(`${baseUrl}/api/v1/idem-probe/create`, {
      method: "POST",
      headers: headers(fx.schoolA, fx.userA, key),
      body: JSON.stringify({ amount: "5.00" }),
    });
    expect(next.status).toBe(200);
    expect(state.calls).toBe(3);

    // Same key under tenant B is a separate row (composite unique + RLS).
    const otherTenant = await fetch(`${baseUrl}/api/v1/idem-probe/create`, {
      method: "POST",
      headers: headers(fx.schoolB, fx.userB, key),
      body: JSON.stringify({ amount: "5.00" }),
    });
    expect(otherTenant.status).toBe(200);
    const otherBody = (await otherTenant.json()) as SuccessEnvelope<{
      seq: number;
    }>;
    expect(otherBody.data.seq).toBe(4);
    expect(state.calls).toBe(4);

    const countA = await ownerRun(
      { schoolId: fx.schoolA, userId: fx.userA },
      `SELECT count(*)::int AS n FROM idempotency_keys WHERE school_id = $1 AND key = $2`,
      [fx.schoolA, key],
    );
    const countB = await ownerRun(
      { schoolId: fx.schoolB, userId: fx.userB },
      `SELECT count(*)::int AS n FROM idempotency_keys WHERE school_id = $1 AND key = $2`,
      [fx.schoolB, key],
    );
    expect(countA.rows[0].n).toBe(1);
    expect(countB.rows[0].n).toBe(1);
  });

  it("runs the handler once for concurrent duplicates and replays the result to both", async () => {
    const key = `idem-concurrent-${runId}`;
    state.slowCalls = 0;
    const [a, b] = await Promise.all([
      fetch(`${baseUrl}/api/v1/idem-probe/slow`, {
        method: "POST",
        headers: headers(fx.schoolA, fx.userA, key),
      }),
      fetch(`${baseUrl}/api/v1/idem-probe/slow`, {
        method: "POST",
        headers: headers(fx.schoolA, fx.userA, key),
      }),
    ]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    const bodyA = (await a.json()) as SuccessEnvelope<{ seq: number }>;
    const bodyB = (await b.json()) as SuccessEnvelope<{ seq: number }>;
    expect(state.slowCalls).toBe(1);
    expect(bodyA.data).toEqual({ seq: 1 });
    expect(bodyB.data).toEqual({ seq: 1 });
  });

  it("rejects a missing or malformed Idempotency-Key with 400 without running the handler", async () => {
    const before = state.calls;
    const missing = await fetch(`${baseUrl}/api/v1/idem-probe/create`, {
      method: "POST",
      headers: headers(fx.schoolA, fx.userA),
      body: JSON.stringify({ amount: "1.00" }),
    });
    expect(missing.status).toBe(400);
    const missingBody = (await missing.json()) as ErrorEnvelope;
    expect(missingBody.error.code).toBe("VALIDATION_ERROR");

    const badKey = await fetch(`${baseUrl}/api/v1/idem-probe/create`, {
      method: "POST",
      headers: headers(fx.schoolA, fx.userA, "short"),
      body: JSON.stringify({ amount: "1.00" }),
    });
    expect(badKey.status).toBe(400);
    expect(state.calls).toBe(before);
  });

  it("releases the claim when the handler fails so the client can retry", async () => {
    const key = `idem-fail-${runId}`;
    const before = state.calls;
    state.failNext = true;
    const failed = await fetch(`${baseUrl}/api/v1/idem-probe/fail-once`, {
      method: "POST",
      headers: headers(fx.schoolA, fx.userA, key),
    });
    expect(failed.status).toBe(409);
    expect(((await failed.json()) as ErrorEnvelope).error.code).toBe(
      "CONFLICT",
    );
    expect(state.calls).toBe(before + 1);

    const rows = await ownerRun(
      { schoolId: fx.schoolA, userId: fx.userA },
      `SELECT count(*)::int AS n FROM idempotency_keys WHERE school_id = $1 AND key = $2`,
      [fx.schoolA, key],
    );
    expect(rows.rows[0].n).toBe(0);

    const retry = await fetch(`${baseUrl}/api/v1/idem-probe/fail-once`, {
      method: "POST",
      headers: headers(fx.schoolA, fx.userA, key),
    });
    expect(retry.status).toBe(200);
    expect(state.calls).toBe(before + 2);
  });

  it("leaves routes without @Idempotent() untouched", async () => {
    const res = await fetch(`${baseUrl}/api/v1/idem-probe/plain`, {
      method: "POST",
      headers: headers(fx.schoolA, fx.userA),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as SuccessEnvelope<{ ok: boolean }>;
    expect(body.data.ok).toBe(true);
  });
});
