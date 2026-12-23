import { Get } from "@nestjs/common";
import { DiscoveryModule, DiscoveryService } from "@nestjs/core";
import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AppModule } from "../../app.module.js";
import { TEST_ENV } from "../../config/test-config.js";
import { Authenticated } from "../decorators/authenticated.decorator.js";
import { Public } from "../decorators/public.decorator.js";
import { RequirePermission } from "../decorators/require-permission.decorator.js";
import { describeRoutes, findUnprotectedRoutes } from "./route-security.js";

// P2-12: global route-security guard. Every route in the real application
// must be either @Public() or declare @RequirePermission(...). Adding an
// unguarded route fails this suite.
//
// (Runtime enforcement by SessionGuard → TenantGuard → PermissionGuard lands
// with P3-06/P5-02; this test is the compile-time gate that keeps every new
// controller honest from now on.)

class FakeController {
  @Get("unguarded")
  leak(): void {}

  @Public()
  @Get("open")
  open(): void {}

  @RequirePermission("students.read")
  @Get("guarded")
  guarded(): void {}

  @Authenticated()
  @Get("session-only")
  sessionOnly(): void {}

  notARoute(): void {}
}

describe("P2-12: route-security metadata", () => {
  it("flags a non-public route without a permission key", () => {
    const routes = describeRoutes([{ metatype: FakeController }]);
    expect(routes.map((route) => `${route.method} ${route.path}`)).toEqual(
      expect.arrayContaining(["GET /unguarded", "GET /open", "GET /guarded"]),
    );
    // non-route methods are ignored
    expect(routes.some((route) => route.handler === "notARoute")).toBe(false);

    const unprotected = findUnprotectedRoutes(routes);
    expect(unprotected).toHaveLength(1);
    expect(unprotected[0]?.handler).toBe("leak");
    expect(unprotected[0]?.controller).toBe("FakeController");
  });

  it("accepts @Public(), @Authenticated() and @RequirePermission() routes", () => {
    const routes = describeRoutes([{ metatype: FakeController }]).filter(
      (route) => route.handler !== "leak",
    );
    expect(findUnprotectedRoutes(routes)).toEqual([]);
  });
});

describe("P2-12: application route inventory", () => {
  const originalEnv: Record<string, string | undefined> = {};
  let close: () => Promise<void>;
  let routes: ReturnType<typeof describeRoutes>;

  beforeAll(async () => {
    for (const [key, value] of Object.entries(TEST_ENV)) {
      originalEnv[key] = process.env[key];
      process.env[key] = value;
    }
    const moduleRef = await Test.createTestingModule({
      imports: [DiscoveryModule, AppModule],
    }).compile();
    const discovery = moduleRef.get(DiscoveryService);
    routes = describeRoutes(discovery.getControllers());
    close = () => moduleRef.close();
  });

  afterAll(async () => {
    await close();
    for (const [key, value] of Object.entries(originalEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it("enumerates the application routes", () => {
    expect(routes.length).toBeGreaterThanOrEqual(2);
    const paths = routes.map((route) => `${route.method} ${route.path}`);
    expect(paths).toContain("GET /health/live");
    expect(paths).toContain("GET /health/ready");
  });

  it("every route is @Public(), @Authenticated() or requires a permission", () => {
    expect(findUnprotectedRoutes(routes)).toEqual([]);
  });

  it("includes the CSRF bootstrap route as public", () => {
    const csrf = routes.find(
      (route) =>
        route.controller === "AuthController" &&
        route.path.endsWith("/auth/csrf"),
    );
    expect(csrf?.isPublic).toBe(true);
    expect(csrf?.method).toBe("GET");
  });

  it("marks the health probes as public infrastructure routes", () => {
    const health = routes.filter((route) => route.path.startsWith("/health"));
    expect(health.length).toBeGreaterThanOrEqual(2);
    for (const route of health) {
      expect(route.isPublic).toBe(true);
    }
  });
});
