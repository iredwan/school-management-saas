import { DiscoveryModule, DiscoveryService } from "@nestjs/core";
import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  PERMISSIONS,
  ROLE_PERMISSIONS,
  SCHOOL_ROLES,
  hasPermission,
  type Permission,
  type Role,
} from "@sms/contracts";
import { AppModule } from "../../app.module.js";
import { TEST_ENV } from "../../config/test-config.js";
import { describeRoutes, type RouteDescriptor } from "./route-security.js";

// P15-02 — role/permission matrix generated from ROLE_PERMISSIONS × every
// endpoint in the real AppModule. Every non-public route must carry either a
// known permission key (checked against the role bundles) or be a session-only
// route (`@Authenticated()`). The generated matrix proves the fixed role
// bundles never drift from the route inventory.

interface MatrixRow {
  readonly route: string;
  readonly permission?: Permission;
  readonly allowed: Readonly<Record<Role, boolean>>;
}

function buildMatrix(routes: readonly RouteDescriptor[]): MatrixRow[] {
  const roles: Role[] = [...SCHOOL_ROLES, "super_admin"];
  return routes
    .filter((route) => !route.isPublic)
    .map((route) => {
      const permission = route.permission as Permission | undefined;
      const allowed = Object.fromEntries(
        roles.map((role) => [
          role,
          permission === undefined
            ? route.authenticated
            : hasPermission(role, permission),
        ]),
      ) as Record<Role, boolean>;
      return {
        route: `${route.method} ${route.path}`,
        ...(permission === undefined ? {} : { permission }),
        allowed,
      };
    });
}

describe("P15-02: role × endpoint permission matrix", () => {
  const originalEnv: Record<string, string | undefined> = {};
  let close: () => Promise<void>;
  let routes: RouteDescriptor[];
  let matrix: MatrixRow[];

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
    matrix = buildMatrix(routes);
    close = () => moduleRef.close();
  });

  afterAll(async () => {
    await close();
    for (const [key, value] of Object.entries(originalEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it("enumerates the endpoint inventory (non-empty, includes health/CSRF)", () => {
    expect(routes.length).toBeGreaterThanOrEqual(50);
    const paths = routes.map((route) => `${route.method} ${route.path}`);
    expect(paths).toContain("GET /health/live");
    expect(paths).toContain("GET /auth/csrf");
    expect(matrix.length).toBe(
      routes.filter((route) => !route.isPublic).length,
    );
  });

  it("every route permission key belongs to the PERMISSIONS catalog", () => {
    const known = new Set<string>(PERMISSIONS);
    const unknown = routes
      .filter(
        (route) =>
          route.permission !== undefined && !known.has(route.permission),
      )
      .map((route) => `${route.method} ${route.path} → ${route.permission}`);
    expect(unknown).toEqual([]);
  });

  it("every permission key used by a route is granted to at least one school role", () => {
    const used = new Set<Permission>();
    for (const route of routes) {
      if (route.permission !== undefined) {
        used.add(route.permission as Permission);
      }
    }
    const ungranted = [...used].filter(
      (permission) =>
        !SCHOOL_ROLES.some((role) => hasPermission(role, permission)),
    );
    expect(ungranted).toEqual([]);
  });

  it("generates a role × endpoint matrix where school_admin covers every permission route", () => {
    const permissionRoutes = matrix.filter(
      (row) => row.permission !== undefined,
    );
    expect(permissionRoutes.length).toBeGreaterThan(0);
    for (const row of permissionRoutes) {
      expect(row.allowed.school_admin).toBe(true);
      // super_admin never gets implicit school permissions
      expect(row.allowed.super_admin).toBe(false);
    }
  });

  it("teacher is denied finance/admin routes and allowed attendance/marks routes", () => {
    const denied = [
      "users.manage",
      "users.read",
      "fees.payments.verify",
      "fees.payments.record",
      "fees.invoices.manage",
      "exams.manage",
      "students.write",
      "promotions.execute",
    ];
    const allowed = ["attendance.write", "attendance.read", "marks.enter"];
    for (const row of matrix) {
      if (row.permission === undefined) continue;
      if (denied.includes(row.permission)) {
        expect(row.allowed.teacher, `${row.route} ${row.permission}`).toBe(
          false,
        );
      }
      if (allowed.includes(row.permission)) {
        expect(row.allowed.teacher, `${row.route} ${row.permission}`).toBe(
          true,
        );
      }
    }
  });

  it("accountant can record/verify finance and export but cannot touch academics", () => {
    for (const row of matrix) {
      if (row.permission === undefined) continue;
      if (
        [
          "fees.payments.record",
          "fees.payments.verify",
          "reports.export",
        ].includes(row.permission)
      ) {
        expect(row.allowed.accountant, `${row.route} ${row.permission}`).toBe(
          true,
        );
      }
      if (
        [
          "students.write",
          "attendance.write",
          "marks.enter",
          "users.manage",
        ].includes(row.permission)
      ) {
        expect(row.allowed.accountant, `${row.route} ${row.permission}`).toBe(
          false,
        );
      }
    }
  });

  it("every role bundle only contains catalog permission keys", () => {
    const known = new Set<string>(PERMISSIONS);
    for (const role of Object.keys(ROLE_PERMISSIONS) as Role[]) {
      for (const permission of ROLE_PERMISSIONS[role]) {
        expect(known.has(permission), `${role}:${permission}`).toBe(true);
      }
      // no duplicate entries in a bundle
      expect(new Set(ROLE_PERMISSIONS[role]).size).toBe(
        ROLE_PERMISSIONS[role].length,
      );
    }
  });
});
