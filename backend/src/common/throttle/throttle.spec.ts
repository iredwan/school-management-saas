import { Controller, Get, HttpCode, Module, Post } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ErrorEnvelope, SuccessEnvelope } from "@sms/contracts";
import { configureApp } from "../../bootstrap/configure-app.js";
import { testConfig } from "../../config/test-config.js";
import { requestIdMiddleware } from "../http/request-id.js";
import {
  RATE_LIMIT_PROFILES_KEY,
  RATE_LIMIT_SKIP_KEY,
  RATE_LIMITS,
  RateLimit,
  SkipRateLimit,
} from "./throttle.config.js";
import { AppThrottlerGuard } from "./throttler.guard.js";
import { AppThrottlerModule } from "./throttle.module.js";

// P2-07: named throttle limits (TRD §3.6) + Retry-After. The login profile is
// asserted with the plan's verify step: the 11th attempt ⇒ 429.

@Controller("throttle-probe")
class ThrottleProbeController {
  @Post("login")
  @HttpCode(200)
  @RateLimit("login")
  login(): { ok: boolean } {
    return { ok: true };
  }

  @Get("general")
  general(): { ok: boolean } {
    return { ok: true };
  }

  @Get("skipped")
  @SkipRateLimit()
  skipped(): { ok: boolean } {
    return { ok: true };
  }
}

@Module({
  imports: [AppThrottlerModule],
  controllers: [ThrottleProbeController],
  providers: [{ provide: APP_GUARD, useClass: AppThrottlerGuard }],
})
class ThrottleProbeModule {}

describe("P2-07: throttle configuration", () => {
  it("mirrors the TRD §3.6 named limits", () => {
    expect(RATE_LIMITS.general).toEqual({ limit: 300, ttl: 60_000 });
    expect(RATE_LIMITS.login).toEqual({ limit: 10, ttl: 15 * 60_000 });
    expect(RATE_LIMITS.register).toEqual({ limit: 5, ttl: 60 * 60_000 });
    expect(RATE_LIMITS.otpSend).toEqual({ limit: 3, ttl: 10 * 60_000 });
    expect(RATE_LIMITS.otpVerify).toEqual({ limit: 10, ttl: 10 * 60_000 });
    expect(RATE_LIMITS.forgotPassword).toEqual({ limit: 3, ttl: 60 * 60_000 });
    expect(RATE_LIMITS.upload).toEqual({ limit: 30, ttl: 10 * 60_000 });
  });

  it("sets profile/skip metadata from the decorators", () => {
    expect(
      Reflect.getMetadata(
        RATE_LIMIT_PROFILES_KEY,
        ThrottleProbeController.prototype.login,
      ),
    ).toEqual(["login"]);
    expect(
      Reflect.getMetadata(
        RATE_LIMIT_SKIP_KEY,
        ThrottleProbeController.prototype.skipped,
      ),
    ).toBe(true);
  });
});

describe("P2-07: throttler guard (HTTP)", () => {
  let baseUrl: string;
  let close: () => Promise<void>;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [ThrottleProbeModule],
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

  it("allows 10 login attempts and rejects the 11th with 429 RATE_LIMITED + Retry-After", async () => {
    for (let attempt = 1; attempt <= 10; attempt += 1) {
      const res = await fetch(`${baseUrl}/api/v1/throttle-probe/login`, {
        method: "POST",
      });
      expect(res.status).toBe(200);
      if (attempt === 1) {
        expect(res.headers.get("x-ratelimit-limit-login")).toBe("10");
        expect(res.headers.get("x-ratelimit-remaining-login")).toBe("9");
      }
    }

    const blocked = await fetch(`${baseUrl}/api/v1/throttle-probe/login`, {
      method: "POST",
    });
    expect(blocked.status).toBe(429);
    const retryAfter = blocked.headers.get("retry-after");
    expect(retryAfter).not.toBeNull();
    const seconds = Number(retryAfter);
    expect(Number.isInteger(seconds)).toBe(true);
    expect(seconds).toBeGreaterThanOrEqual(1);
    expect(seconds).toBeLessThanOrEqual(15 * 60);

    const envelope = (await blocked.json()) as ErrorEnvelope;
    expect(envelope.error.code).toBe("RATE_LIMITED");
    expect(envelope.meta.requestId).toBe(blocked.headers.get("x-request-id"));
  });

  it("does not apply the login profile to other routes", async () => {
    for (let i = 0; i < 12; i += 1) {
      const res = await fetch(`${baseUrl}/api/v1/throttle-probe/general`);
      expect(res.status).toBe(200);
      const body = (await res.json()) as SuccessEnvelope<{ ok: boolean }>;
      expect(body.data.ok).toBe(true);
    }
  });

  it("skips throttling for @SkipRateLimit() routes (health probes)", async () => {
    for (let i = 0; i < 15; i += 1) {
      const res = await fetch(`${baseUrl}/api/v1/throttle-probe/skipped`);
      expect(res.status).toBe(200);
    }
  });
});
