import {
  Controller,
  Get,
  Inject,
  Injectable,
  MiddlewareConsumer,
  Module,
  type NestMiddleware,
  type NestModule,
} from "@nestjs/common";
import { Test } from "@nestjs/testing";
import type { NextFunction, Request, Response } from "express";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { configureApp } from "../../bootstrap/configure-app.js";
import { testConfig } from "../../config/test-config.js";
import {
  AUDIT_KEY,
  Audit,
  type AuditMetadata,
} from "../decorators/audit.decorator.js";
import {
  CurrentTenant,
  type CurrentTenantData,
} from "../decorators/current-tenant.decorator.js";
import {
  CurrentUser,
  type CurrentUserData,
} from "../decorators/current-user.decorator.js";
import {
  IDEMPOTENT_KEY,
  Idempotent,
} from "../decorators/idempotent.decorator.js";
import { IS_PUBLIC_KEY, Public } from "../decorators/public.decorator.js";
import {
  PERMISSION_KEY,
  RequirePermission,
} from "../decorators/require-permission.decorator.js";
import { RequestContextModule } from "./context.module.js";
import { RequestContextService } from "./request-context.service.js";
import { requestIdMiddleware, type RequestWithId } from "../http/request-id.js";

// P2-06: request context (nestjs-cls) + decorator metadata + param decorators.

class SampleDecoratedController {
  @Public()
  open(): void {}

  @RequirePermission("students.read")
  list(): void {}

  @Idempotent()
  @Audit({ action: "payment.record", targetType: "payment" })
  pay(): void {}
}

describe("P2-06: decorator metadata", () => {
  it("exposes @Public() metadata", () => {
    expect(
      Reflect.getMetadata(
        IS_PUBLIC_KEY,
        SampleDecoratedController.prototype.open,
      ),
    ).toBe(true);
    expect(
      Reflect.getMetadata(
        IS_PUBLIC_KEY,
        SampleDecoratedController.prototype.list,
      ),
    ).toBeUndefined();
  });

  it("exposes @RequirePermission() metadata", () => {
    expect(
      Reflect.getMetadata(
        PERMISSION_KEY,
        SampleDecoratedController.prototype.list,
      ),
    ).toBe("students.read");
  });

  it("exposes @Idempotent() metadata", () => {
    expect(
      Reflect.getMetadata(
        IDEMPOTENT_KEY,
        SampleDecoratedController.prototype.pay,
      ),
    ).toBe(true);
    expect(
      Reflect.getMetadata(
        IDEMPOTENT_KEY,
        SampleDecoratedController.prototype.open,
      ),
    ).toBeUndefined();
  });

  it("exposes @Audit() metadata", () => {
    expect(
      Reflect.getMetadata(AUDIT_KEY, SampleDecoratedController.prototype.pay),
    ).toEqual({
      action: "payment.record",
      targetType: "payment",
    } satisfies AuditMetadata);
  });
});

@Injectable()
class ProbeContextMiddleware implements NestMiddleware {
  constructor(
    @Inject(RequestContextService) private readonly ctx: RequestContextService,
  ) {}

  use(req: Request, _res: Response, next: NextFunction): void {
    const request = req as RequestWithId;
    const header = (name: string): string | undefined => {
      const value = request.headers[name];
      return typeof value === "string" ? value : undefined;
    };
    const userId = header("x-test-user");
    if (userId !== undefined) {
      this.ctx.setUser({ userId, role: "school_admin" });
      this.ctx.setTenant({
        schoolId: header("x-test-school") ?? "school-1",
        platformMode: header("x-test-platform") === "on",
      });
    }
    next();
  }
}

@Controller("ctx-probe")
class ContextProbeController {
  constructor(
    @Inject(RequestContextService) private readonly ctx: RequestContextService,
  ) {}

  @Get()
  read(
    @CurrentUser() user: CurrentUserData,
    @CurrentTenant() tenant: CurrentTenantData,
  ): {
    user: CurrentUserData;
    tenant: CurrentTenantData;
    snapshot: ReturnType<RequestContextService["snapshot"]>;
    tenantCtx: ReturnType<RequestContextService["toTenantCtx"]>;
  } {
    return {
      user,
      tenant,
      snapshot: this.ctx.snapshot(),
      tenantCtx: this.ctx.toTenantCtx(),
    };
  }
}

@Module({
  imports: [RequestContextModule],
  controllers: [ContextProbeController],
  providers: [ProbeContextMiddleware],
})
class ContextProbeModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(ProbeContextMiddleware).forRoutes("*");
  }
}

describe("P2-06: RequestContextService and param decorators (HTTP)", () => {
  let baseUrl: string;
  let close: () => Promise<void>;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [ContextProbeModule],
    }).compile();
    const app = moduleRef.createNestApplication();
    app.use(requestIdMiddleware);
    configureApp(app, testConfig());
    await app.listen(0);
    baseUrl = `http://127.0.0.1:${new URL(await app.getUrl()).port}`;
    close = () => app.close();
  });

  afterAll(async () => {
    await close();
  });

  interface ProbeEnvelope {
    data: {
      user: CurrentUserData;
      tenant: CurrentTenantData;
      snapshot: {
        requestId: string;
        userId?: string;
        schoolId?: string;
        role?: string;
        platformMode: boolean;
      };
      tenantCtx: {
        schoolId?: string;
        userId?: string;
        platformMode?: boolean;
      };
    };
    meta: { requestId: string };
  }

  it("exposes the context set by guards/middleware through the service and decorators", async () => {
    const res = await fetch(`${baseUrl}/api/v1/ctx-probe`, {
      headers: {
        "x-test-user": "user-1",
        "x-test-school": "school-42",
      },
    });
    expect(res.status).toBe(200);
    const requestId = res.headers.get("x-request-id");
    const envelope = (await res.json()) as ProbeEnvelope;
    expect(envelope.data.user).toEqual({
      userId: "user-1",
      schoolId: "school-42",
      role: "school_admin",
      platformMode: false,
    });
    expect(envelope.data.tenant).toEqual({
      schoolId: "school-42",
      platformMode: false,
    });
    expect(envelope.data.snapshot.requestId).toBe(requestId);
    expect(envelope.data.snapshot.userId).toBe("user-1");
    expect(envelope.data.tenantCtx).toEqual({
      schoolId: "school-42",
      userId: "user-1",
      platformMode: false,
    });
    expect(envelope.meta.requestId).toBe(requestId);
  });

  it("reports platform mode and empty values when no context was set", async () => {
    const res = await fetch(`${baseUrl}/api/v1/ctx-probe`, {
      headers: {
        "x-test-user": "super-1",
        "x-test-school": "school-99",
        "x-test-platform": "on",
      },
    });
    const envelope = (await res.json()) as ProbeEnvelope;
    expect(envelope.data.tenant.platformMode).toBe(true);
    expect(envelope.data.tenantCtx.platformMode).toBe(true);

    const noContext = await fetch(`${baseUrl}/api/v1/ctx-probe`);
    const empty = (await noContext.json()) as ProbeEnvelope;
    expect(empty.data.user.userId).toBeUndefined();
    expect(empty.data.tenant.schoolId).toBeUndefined();
    expect(empty.data.tenant.platformMode).toBe(false);
  });
});
