import { Controller, Get, Module, Query } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PageQuerySchema } from "@sms/contracts";
import { configureApp } from "../bootstrap/configure-app.js";
import { testConfig } from "../config/test-config.js";
import { createOpenApiDocument, setupOpenApi } from "./openapi.js";

// P2-11: OpenAPI document from Nest routes + Zod contracts, served at
// /api/docs in non-production only, with error-envelope and pagination
// components.

const ProbeQuerySchema = PageQuerySchema(["name", "createdAt"]);

@Controller("openapi-probe")
class OpenApiProbeController {
  @Get()
  list(@Query({ schema: ProbeQuerySchema }) query: unknown): {
    ok: boolean;
    query: unknown;
  } {
    return { ok: true, query };
  }
}

@Module({ controllers: [OpenApiProbeController] })
class OpenApiProbeModule {}

interface OpenApiSchema {
  properties?: Record<string, unknown>;
  enum?: unknown[];
  required?: string[];
  additionalProperties?: boolean;
}

interface OpenApiDocument {
  paths: Record<
    string,
    {
      get?: {
        parameters?: Array<{
          name: string;
          in: string;
          schema?: OpenApiSchema;
        }>;
      };
    }
  >;
  components?: { schemas?: Record<string, OpenApiSchema> };
}

describe("P2-11: OpenAPI document and dev-only docs route", () => {
  let devUrl: string;
  let closeDev: () => Promise<void>;
  let prodUrl: string;
  let closeProd: () => Promise<void>;

  beforeAll(async () => {
    const devModule = await Test.createTestingModule({
      imports: [OpenApiProbeModule],
    }).compile();
    const devApp = devModule.createNestApplication();
    const devConfig = testConfig({ NODE_ENV: "development" });
    configureApp(devApp, devConfig);
    setupOpenApi(devApp, devConfig);
    await devApp.listen(0);
    devUrl = `http://127.0.0.1:${new URL(await devApp.getUrl()).port}`;
    closeDev = () => devApp.close();

    const prodModule = await Test.createTestingModule({
      imports: [OpenApiProbeModule],
    }).compile();
    const prodApp = prodModule.createNestApplication();
    const prodConfig = testConfig({ NODE_ENV: "production" });
    configureApp(prodApp, prodConfig);
    setupOpenApi(prodApp, prodConfig);
    await prodApp.listen(0);
    prodUrl = `http://127.0.0.1:${new URL(await prodApp.getUrl()).port}`;
    closeProd = () => prodApp.close();
  });

  afterAll(async () => {
    await closeDev();
    await closeProd();
  });

  it("serves the JSON document in development with error envelope + pagination components", async () => {
    const res = await fetch(`${devUrl}/api/docs-json`);
    expect(res.status).toBe(200);
    const document = (await res.json()) as OpenApiDocument;
    const schemas = document.components?.schemas ?? {};

    expect(Object.keys(schemas)).toEqual(
      expect.arrayContaining([
        "ErrorEnvelope",
        "PageMeta",
        "PageQueryBase",
        "PaginatedResponse",
      ]),
    );
    const errorEnvelope = schemas.ErrorEnvelope as {
      properties?: { error?: OpenApiSchema };
    };
    const errorProps = errorEnvelope.properties?.error;
    expect(errorProps?.properties?.code).toBeDefined();
    expect(errorProps?.properties?.message).toBeDefined();
    expect(errorProps?.properties?.fieldErrors).toBeDefined();

    const paginated = schemas.PaginatedResponse;
    expect(paginated?.properties).toEqual(
      expect.objectContaining({
        items: expect.anything(),
        page: expect.anything(),
        pageSize: expect.anything(),
        totalItems: expect.anything(),
        totalPages: expect.anything(),
      }),
    );
    expect(schemas.PageMeta?.properties).toBeDefined();
    expect(schemas.PageQueryBase?.properties?.pageSize).toBeDefined();
  });

  it("documents the endpoint query parameters from the Zod schema (incl. sort allow-list)", async () => {
    const res = await fetch(`${devUrl}/api/docs-json`);
    const document = (await res.json()) as OpenApiDocument;
    const pathKey = Object.keys(document.paths).find((key) =>
      key.includes("/openapi-probe"),
    );
    expect(pathKey).toBeDefined();
    const parameters = document.paths[pathKey ?? ""]?.get?.parameters ?? [];
    const byName = new Map(parameters.map((p) => [p.name, p]));
    expect([...byName.keys()]).toEqual(
      expect.arrayContaining([
        "page",
        "pageSize",
        "search",
        "sortBy",
        "sortOrder",
      ]),
    );
    expect(byName.get("sortBy")?.schema?.enum).toEqual(["name", "createdAt"]);
  });

  it("serves Swagger UI at /api/docs in development", async () => {
    const res = await fetch(`${devUrl}/api/docs`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
  });

  it("does not mount /api/docs or /api/docs-json in production", async () => {
    const json = await fetch(`${prodUrl}/api/docs-json`);
    expect(json.status).toBe(404);
    const ui = await fetch(`${prodUrl}/api/docs`);
    expect(ui.status).toBe(404);
  });

  it("builds the document directly from an initialized app", async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [OpenApiProbeModule],
    }).compile();
    const app = moduleRef.createNestApplication();
    configureApp(app, testConfig({ NODE_ENV: "development" }));
    await app.init();
    const document = createOpenApiDocument(app);
    expect(document.components?.schemas?.ErrorEnvelope).toBeDefined();
    expect(document.components?.schemas?.PageMeta).toBeDefined();
    expect(
      Object.keys(document.paths).some((p) => p.includes("openapi-probe")),
    ).toBe(true);
    await app.close();
  });
});
