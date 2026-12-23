import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { describe, expect, it } from "vitest";
import { configureApp } from "../bootstrap/configure-app.js";
import { requestIdMiddleware } from "../common/http/request-id.js";
import { testConfig } from "../config/test-config.js";
import { PrismaService } from "../database/prisma.service.js";
import { HealthController } from "./health.controller.js";
import { HealthService } from "./health.service.js";

// P2-10: health probes — live never touches the DB, ready pings it and turns
// any failure into a generic 503 without error details.

async function startHealthApp(
  ping: () => Promise<unknown>,
): Promise<{ baseUrl: string; close: () => Promise<void> }> {
  const moduleRef = await Test.createTestingModule({
    controllers: [HealthController],
    providers: [
      HealthService,
      {
        provide: PrismaService,
        useValue: { $queryRaw: ping },
      },
    ],
  }).compile();
  const app: INestApplication = moduleRef.createNestApplication();
  app.use(requestIdMiddleware);
  configureApp(app, testConfig());
  await app.listen(0);
  return {
    baseUrl: `http://127.0.0.1:${new URL(await app.getUrl()).port}`,
    close: () => app.close(),
  };
}

describe("P2-10: health probes", () => {
  it("GET /health/live returns raw 200 {status:'ok'} without touching the DB", async () => {
    let pings = 0;
    const app = await startHealthApp(async () => {
      pings += 1;
      return [{ ok: 1 }];
    });
    try {
      const res = await fetch(`${app.baseUrl}/health/live`);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ status: "ok" });
      expect(res.headers.get("x-request-id")).toMatch(/^[0-9a-f-]{36}$/);
      expect(pings).toBe(0);
    } finally {
      await app.close();
    }
  });

  it("GET /health/ready returns raw 200 {status:'ok'} when the DB ping succeeds", async () => {
    let pings = 0;
    const app = await startHealthApp(async () => {
      pings += 1;
      return [{ "?column?": 1 }];
    });
    try {
      const res = await fetch(`${app.baseUrl}/health/ready`);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ status: "ok" });
      expect(pings).toBe(1);
    } finally {
      await app.close();
    }
  });

  it("GET /health/ready returns a generic 503 when the database is down", async () => {
    const app = await startHealthApp(async () => {
      throw new Error(
        "connect ECONNREFUSED 10.0.0.5:5432 password=hunter2-db-secret",
      );
    });
    try {
      const res = await fetch(`${app.baseUrl}/health/ready`);
      expect(res.status).toBe(503);
      const text = await res.text();
      expect(JSON.parse(text)).toEqual({ status: "unavailable" });
      expect(text).not.toContain("ECONNREFUSED");
      expect(text).not.toContain("hunter2");
      expect(text).not.toContain("password");
      expect(text).not.toContain("stack");
    } finally {
      await app.close();
    }
  });
});
