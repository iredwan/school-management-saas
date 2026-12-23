import { Body, Controller, Get, Module, Post } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import type { ErrorEnvelope, SuccessEnvelope } from "@sms/contracts";
import { configureApp } from "../../bootstrap/configure-app.js";
import { testConfig } from "../../config/test-config.js";
import { RawResponse } from "../decorators/raw-response.decorator.js";
import { AppError } from "../errors/app-error.js";
import { requestIdMiddleware } from "../http/request-id.js";
import { issuesToFieldErrors } from "./validation.js";

// P2-04: production validation pipe + response envelope + error envelope,
// exercised through the real HTTP pipeline (configureApp).

const ProbeSchema = z.strictObject({
  name: z.string().min(2),
  age: z.number().int().min(0),
});

@Controller("validation-probe")
class ValidationProbeController {
  @Post()
  create(@Body({ schema: ProbeSchema }) body: { name: string; age: number }): {
    received: { name: string; age: number };
  } {
    return { received: body };
  }

  @Get("list")
  list(): { items: string[] } {
    return { items: ["a", "b"] };
  }

  @Get("raw")
  @RawResponse()
  raw(): { ok: boolean } {
    return { ok: true };
  }

  @Get("app-error")
  appError(): never {
    throw new AppError("NOT_FOUND", "Student not found.");
  }

  @Get("boom")
  boom(): never {
    throw new Error("SELECT * FROM users WHERE password = 'hunter2-secret'");
  }

  @Get("empty")
  empty(): void {
    return undefined;
  }
}

@Module({ controllers: [ValidationProbeController] })
class ValidationProbeModule {}

describe("P2-04: issuesToFieldErrors", () => {
  it("extracts the unknown key from Zod 4's empty-path message (ADR-003 pinned behavior)", () => {
    // Zod 4 reports a strict-object unknown key with NO path but the key in
    // the message. This test locks that behavior for the production pipe.
    const parsed = ProbeSchema.safeParse({ name: "Ali", age: 3, extra: true });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      const unknown = parsed.error.issues.find((issue) =>
        issue.message.startsWith("Unrecognized key"),
      );
      expect(unknown?.path).toEqual([]); // EMPTY path — the quirk
      expect(unknown?.message).toBe('Unrecognized key: "extra"');
      const fieldErrors = issuesToFieldErrors(parsed.error.issues);
      expect(fieldErrors.extra).toBe('Unrecognized key: "extra"');
    }
  });

  it("maps invalid values to dotted paths and joins multiple issues per key", () => {
    const errors = issuesToFieldErrors([
      { message: "Too small", path: ["name"] },
      { message: "Invalid email", path: ["contact", { key: "email" }] },
      { message: "First problem", path: ["age"] },
      { message: "Second problem", path: ["age"] },
      { message: "Whole body invalid" },
    ]);
    expect(errors.name).toBe("Too small");
    expect(errors["contact.email"]).toBe("Invalid email");
    expect(errors.age).toBe("First problem; Second problem");
    expect(errors.body).toBe("Whole body invalid");
  });
});

describe("P2-04: validation, envelope and error filter (HTTP)", () => {
  let baseUrl: string;
  let close: () => Promise<void>;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [ValidationProbeModule],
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

  it("wraps a valid POST result in { data, meta.requestId } with 201", async () => {
    const res = await fetch(`${baseUrl}/api/v1/validation-probe`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Ali", age: 30 }),
    });
    expect(res.status).toBe(201);
    const envelope = (await res.json()) as SuccessEnvelope<{
      received: { name: string; age: number };
    }>;
    expect(envelope.data.received).toEqual({ name: "Ali", age: 30 });
    expect(envelope.meta.requestId).toBe(res.headers.get("x-request-id"));
  });

  it("wraps GET results in the envelope too", async () => {
    const res = await fetch(`${baseUrl}/api/v1/validation-probe/list`);
    expect(res.status).toBe(200);
    const envelope = (await res.json()) as SuccessEnvelope<{
      items: string[];
    }>;
    expect(envelope.data.items).toEqual(["a", "b"]);
    expect(typeof envelope.meta.requestId).toBe("string");
  });

  it("rejects an unknown key with 422 VALIDATION_ERROR and fieldErrors.extra", async () => {
    const res = await fetch(`${baseUrl}/api/v1/validation-probe`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Ali", age: 30, extra: true }),
    });
    expect(res.status).toBe(422);
    const envelope = (await res.json()) as ErrorEnvelope;
    expect(envelope.error.code).toBe("VALIDATION_ERROR");
    expect(envelope.error.message).toBe("Validation failed");
    expect(envelope.error.fieldErrors?.extra).toBe('Unrecognized key: "extra"');
    expect(envelope.meta.requestId).toBe(res.headers.get("x-request-id"));
    expect(res.headers.get("x-request-id")).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("maps invalid values to fieldErrors with 422", async () => {
    const res = await fetch(`${baseUrl}/api/v1/validation-probe`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "x", age: -1 }),
    });
    expect(res.status).toBe(422);
    const envelope = (await res.json()) as ErrorEnvelope;
    expect(envelope.error.code).toBe("VALIDATION_ERROR");
    expect(envelope.error.fieldErrors?.name).toBeDefined();
    expect(envelope.error.fieldErrors?.age).toBeDefined();
  });

  it("passes @RawResponse() handlers through without the envelope", async () => {
    const res = await fetch(`${baseUrl}/api/v1/validation-probe/raw`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it("renders AppError through the error envelope", async () => {
    const res = await fetch(`${baseUrl}/api/v1/validation-probe/app-error`);
    expect(res.status).toBe(404);
    const envelope = (await res.json()) as ErrorEnvelope;
    expect(envelope.error).toEqual({
      code: "NOT_FOUND",
      message: "Student not found.",
    });
    expect(typeof envelope.meta.requestId).toBe("string");
  });

  it("hides internal error details behind a generic 500 envelope", async () => {
    const res = await fetch(`${baseUrl}/api/v1/validation-probe/boom`);
    expect(res.status).toBe(500);
    const text = await res.text();
    const envelope = JSON.parse(text) as ErrorEnvelope;
    expect(envelope.error.code).toBe("INTERNAL_ERROR");
    expect(envelope.error.message).toBe("Something went wrong.");
    expect(text).not.toContain("SELECT");
    expect(text).not.toContain("hunter2");
    expect(text).not.toContain("stack");
  });

  it("returns an empty body for handlers returning undefined", async () => {
    const res = await fetch(`${baseUrl}/api/v1/validation-probe/empty`);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("");
  });
});
