import { Controller, Get, Module, Post, Req } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import type { Request } from "express";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testConfig } from "../config/test-config.js";
import { PrismaService } from "../database/prisma.service.js";
import { HealthController } from "../health/health.controller.js";
import { HealthService } from "../health/health.service.js";
import { configureApp, BODY_LIMIT } from "./configure-app.js";

// P2-03: security middleware snapshot — helmet headers, cookie parsing,
// 1 MB JSON body limit, exact-origin CORS allowlist.

@Controller("security-probe")
class SecurityProbeController {
  @Post()
  echo(@Req() req: Request): { cookies: Record<string, string>; size: number } {
    const body = req.body as unknown[] | Record<string, unknown>;
    const size = Array.isArray(body) ? body.length : Object.keys(body).length;
    return {
      cookies: req.cookies as Record<string, string>,
      size,
    };
  }

  @Get()
  hello(): { ok: boolean } {
    return { ok: true };
  }
}

@Module({
  controllers: [SecurityProbeController, HealthController],
  providers: [
    HealthService,
    {
      provide: PrismaService,
      useValue: { $queryRaw: (): Promise<unknown[]> => Promise.resolve([]) },
    },
  ],
})
class SecurityProbeModule {}

const ALLOWED_ORIGIN = "http://allowed.test";

describe("P2-03: configureApp security middleware", () => {
  let baseUrl: string;
  let close: () => Promise<void>;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [SecurityProbeModule],
    }).compile();
    const app = moduleRef.createNestApplication();
    configureApp(
      app,
      testConfig({
        CORS_ALLOWED_ORIGINS: ALLOWED_ORIGIN,
        TRUST_PROXY: "1",
      }),
    );
    await app.listen(0);
    baseUrl = `http://127.0.0.1:${new URL(await app.getUrl()).port}`;
    close = () => app.close();
  });

  afterAll(async () => {
    await close();
  });

  it("sets the helmet security headers snapshot", async () => {
    const res = await fetch(`${baseUrl}/api/v1/security-probe`);
    expect(res.status).toBe(200);
    // Snapshot of the security-relevant response headers.
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("x-frame-options")).toBe("SAMEORIGIN");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    expect(res.headers.get("x-dns-prefetch-control")).toBe("off");
    expect(res.headers.get("x-download-options")).toBe("noopen");
    expect(res.headers.get("x-permitted-cross-domain-policies")).toBe("none");
    expect(res.headers.get("x-xss-protection")).toBe("0");
    expect(res.headers.get("cross-origin-opener-policy")).toBe("same-origin");
    expect(res.headers.get("strict-transport-security")).toContain("max-age=");
    expect(res.headers.get("content-security-policy")).toContain(
      "default-src 'self'",
    );
    expect(res.headers.get("x-powered-by")).toBeNull();
  });

  it("allows exactly the configured CORS origin with credentials", async () => {
    const res = await fetch(`${baseUrl}/api/v1/security-probe`, {
      headers: { origin: ALLOWED_ORIGIN },
    });
    expect(res.headers.get("access-control-allow-origin")).toBe(ALLOWED_ORIGIN);
    expect(res.headers.get("access-control-allow-credentials")).toBe("true");
    expect(res.headers.get("vary")).toContain("Origin");
  });

  it("gives a disallowed origin no ACAO header", async () => {
    const res = await fetch(`${baseUrl}/api/v1/security-probe`, {
      headers: { origin: "http://evil.test" },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("rejects CORS preflight from a disallowed origin without ACAO", async () => {
    const res = await fetch(`${baseUrl}/api/v1/security-probe`, {
      method: "OPTIONS",
      headers: {
        origin: "http://evil.test",
        "access-control-request-method": "POST",
      },
    });
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("parses cookies with cookie-parser", async () => {
    const res = await fetch(`${baseUrl}/api/v1/security-probe`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: "sms_sid=abc123; theme=dark",
      },
      body: JSON.stringify({ ok: true }),
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as {
      data: { cookies: Record<string, string> };
    };
    expect(body.data.cookies).toEqual({ sms_sid: "abc123", theme: "dark" });
  });

  it(`enforces the ${BODY_LIMIT} JSON body limit with 413`, async () => {
    const big = { blob: "x".repeat(1024 * 1024 + 10) };
    const res = await fetch(`${baseUrl}/api/v1/security-probe`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(big),
    });
    expect(res.status).toBe(413);
  });

  it("keeps health routes outside the /api/v1 prefix", async () => {
    const live = await fetch(`${baseUrl}/health/live`);
    expect(live.status).toBe(200);
    const prefixed = await fetch(`${baseUrl}/api/v1/health/live`);
    expect(prefixed.status).toBe(404);
  });
});
