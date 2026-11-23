import { Test } from "@nestjs/testing";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ErrorEnvelope } from "@sms/contracts";
import { EchoController } from "./echo.controller.js";
import { buildSpikeValidationPipe } from "./spike.validation.js";

interface OpenApiSchemaShape {
  properties?: Record<string, unknown>;
  required?: string[];
  additionalProperties?: boolean;
  $ref?: string;
}

interface OpenApiDocShape {
  paths: Record<
    string,
    {
      post: {
        requestBody?: {
          content: {
            "application/json"?: { schema: OpenApiSchemaShape };
          };
        };
      };
    }
  >;
  components?: { schemas?: Record<string, OpenApiSchemaShape> };
}

describe("P0-12 spike: Standard Schema validation + OpenAPI from Zod", () => {
  let baseUrl: string;
  let close: () => Promise<void>;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [EchoController],
    }).compile();

    const app = moduleRef.createNestApplication();
    app.useGlobalPipes(buildSpikeValidationPipe());
    SwaggerModule.setup("api", app, () =>
      SwaggerModule.createDocument(
        app,
        new DocumentBuilder()
          .setTitle("P0-12 spike")
          .setVersion("0.0.0")
          .build(),
      ),
    );
    await app.listen(0);
    const port = new URL(await app.getUrl()).port;
    baseUrl = `http://127.0.0.1:${port}`;
    close = () => app.close();
  });

  afterAll(async () => {
    await close();
  });

  it("(খ) accepts a valid body with 200", async () => {
    const res = await fetch(`${baseUrl}/spike/echo`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "spike", age: 3 }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ name: "spike", age: 3 });
  });

  it("(ক) rejects an unknown key on the strict schema with 422 VALIDATION_ERROR envelope", async () => {
    const res = await fetch(`${baseUrl}/spike/echo`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "spike", age: 3, extra: true }),
    });
    expect(res.status).toBe(422);
    const body = (await res.json()) as ErrorEnvelope;
    expect(body.error.code).toBe("VALIDATION_ERROR");
    expect(body.error.message).toBe("Validation failed");
    expect(Object.keys(body.error.fieldErrors ?? {})).toContain("extra");
    expect(typeof body.meta.requestId).toBe("string");
  });

  it("(ক) maps invalid values to fieldErrors paths with 422", async () => {
    const res = await fetch(`${baseUrl}/spike/echo`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "x", age: -1 }),
    });
    expect(res.status).toBe(422);
    const body = (await res.json()) as ErrorEnvelope;
    expect(body.error.code).toBe("VALIDATION_ERROR");
    expect(body.error.fieldErrors?.name).toBeDefined();
    expect(body.error.fieldErrors?.age).toBeDefined();
  });

  it("(গ) generates OpenAPI from the Zod schema natively (no converter configured)", async () => {
    const res = await fetch(`${baseUrl}/api-json`);
    expect(res.status).toBe(200);
    const doc = (await res.json()) as OpenApiDocShape;
    const pathItem = doc.paths["/spike/echo"];
    if (pathItem === undefined) {
      throw new Error("/spike/echo missing from OpenAPI document");
    }
    let schema: OpenApiSchemaShape | undefined =
      pathItem.post.requestBody?.content["application/json"]?.schema;
    if (schema === undefined) {
      throw new Error("request body schema missing from OpenAPI document");
    }
    if (typeof schema.$ref === "string") {
      const name = schema.$ref.split("/").pop();
      const component =
        name === undefined ? undefined : doc.components?.schemas?.[name];
      if (component === undefined) {
        throw new Error(
          `component ${String(name)} missing from OpenAPI document`,
        );
      }
      schema = component;
    }
    expect(Object.keys(schema.properties ?? {}).sort()).toEqual([
      "age",
      "name",
    ]);
    expect(schema.required).toEqual(expect.arrayContaining(["name", "age"]));
    expect(schema.additionalProperties).toBe(false);
  });
});
