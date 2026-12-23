import {
  ArgumentsHost,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Logger,
  NotFoundException,
  PayloadTooLargeException,
  ServiceUnavailableException,
  UnprocessableEntityException,
  UnsupportedMediaTypeException,
} from "@nestjs/common";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ErrorEnvelope } from "@sms/contracts";
import { AllExceptionsFilter } from "./all-exceptions.filter.js";
import { AppError } from "./app-error.js";

// P2-04: status/code mapping of the global exception filter and the guarantee
// that internal details never reach the response.

interface CapturedResponse {
  statusCode?: number;
  body?: unknown;
  jsonCalls: number;
}

const filter = new AllExceptionsFilter();

function runFilter(
  exception: unknown,
  options: { requestId?: string; headersSent?: boolean } = {},
): CapturedResponse {
  const captured: CapturedResponse = { jsonCalls: 0 };
  const response = {
    headersSent: options.headersSent ?? false,
    status(code: number) {
      captured.statusCode = code;
      return this;
    },
    json(body: unknown) {
      captured.jsonCalls += 1;
      captured.body = body;
      return this;
    },
  };
  const host = {
    switchToHttp: () => ({
      getResponse: () => response,
      getRequest: () => ({
        requestId: options.requestId ?? "req-test-1",
        method: "POST",
        url: "/api/v1/probe",
      }),
    }),
  } as unknown as ArgumentsHost;
  filter.catch(exception, host);
  return captured;
}

describe("P2-04: AllExceptionsFilter", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("maps every stable AppError code to its HTTP status and envelope", () => {
    const cases: Array<[ConstructorParameters<typeof AppError>[0], number]> = [
      ["VALIDATION_ERROR", 422],
      ["UNAUTHENTICATED", 401],
      ["FORBIDDEN", 403],
      ["NOT_FOUND", 404],
      ["CONFLICT", 409],
      ["EMAIL_NOT_VERIFIED", 403],
      ["OTP_INVALID", 422],
      ["OTP_EXPIRED", 422],
      ["RATE_LIMITED", 429],
      ["PAYLOAD_TOO_LARGE", 413],
      ["UNSUPPORTED_MEDIA_TYPE", 415],
      ["INTERNAL_ERROR", 500],
    ];
    for (const [code, status] of cases) {
      const result = runFilter(new AppError(code));
      expect(result.statusCode).toBe(status);
      const envelope = result.body as ErrorEnvelope;
      expect(envelope.error.code).toBe(code);
      expect(envelope.error.message.length).toBeGreaterThan(0);
      expect(envelope.meta.requestId).toBe("req-test-1");
    }
  });

  it("keeps an explicit AppError message and fieldErrors", () => {
    const result = runFilter(
      new AppError("CONFLICT", "Version mismatch.", {
        fieldErrors: { version: "Reload and try again" },
      }),
    );
    expect(result.statusCode).toBe(409);
    expect(result.body).toEqual({
      error: {
        code: "CONFLICT",
        message: "Version mismatch.",
        fieldErrors: { version: "Reload and try again" },
      },
      meta: { requestId: "req-test-1" },
    });
  });

  it("maps HTTP exceptions to the status-derived stable code with a generic message", () => {
    const cases: Array<[HttpException, number, string]> = [
      [
        new BadRequestException("internal parser detail"),
        400,
        "VALIDATION_ERROR",
      ],
      [new UnprocessableEntityException("detail"), 422, "VALIDATION_ERROR"],
      [new ForbiddenException("detail"), 403, "FORBIDDEN"],
      [new NotFoundException("Cannot GET /secret"), 404, "NOT_FOUND"],
      [new ConflictException("detail"), 409, "CONFLICT"],
      [new PayloadTooLargeException(), 413, "PAYLOAD_TOO_LARGE"],
      [new UnsupportedMediaTypeException(), 415, "UNSUPPORTED_MEDIA_TYPE"],
      [
        new ServiceUnavailableException("db down at 10.0.0.5"),
        503,
        "INTERNAL_ERROR",
      ],
    ];
    for (const [exception, status, code] of cases) {
      const result = runFilter(exception);
      expect(result.statusCode).toBe(status);
      const envelope = result.body as ErrorEnvelope;
      expect(envelope.error.code).toBe(code);
      expect(envelope.error.message).not.toContain("detail");
      expect(JSON.stringify(envelope)).not.toContain("10.0.0.5");
      expect(JSON.stringify(envelope)).not.toContain("Cannot GET");
    }
  });

  it("maps 429 to RATE_LIMITED with the generic message", () => {
    const result = runFilter(new HttpException("ThrottlerException", 429));
    expect(result.statusCode).toBe(429);
    expect((result.body as ErrorEnvelope).error.code).toBe("RATE_LIMITED");
  });

  it("maps express body-parser errors (numeric status, non-HttpException)", () => {
    const tooLarge = runFilter({ status: 413, type: "entity.too.large" });
    expect(tooLarge.statusCode).toBe(413);
    expect((tooLarge.body as ErrorEnvelope).error.code).toBe(
      "PAYLOAD_TOO_LARGE",
    );
    const malformed = runFilter({
      statusCode: 400,
      type: "entity.parse.failed",
    });
    expect(malformed.statusCode).toBe(400);
    expect((malformed.body as ErrorEnvelope).error.code).toBe(
      "VALIDATION_ERROR",
    );
  });

  it("turns unexpected errors into a generic 500 with no stack, SQL or internal message", () => {
    const errorSpy = vi
      .spyOn(Logger.prototype, "error")
      .mockImplementation(() => undefined);
    const error = new Error(
      "SELECT * FROM users WHERE email = 'victim@example.test' — password=hunter2",
    );
    const result = runFilter(error);
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(result.statusCode).toBe(500);
    const text = JSON.stringify(result.body);
    expect((result.body as ErrorEnvelope).error.code).toBe("INTERNAL_ERROR");
    expect((result.body as ErrorEnvelope).error.message).toBe(
      "Something went wrong.",
    );
    expect(text).not.toContain("SELECT");
    expect(text).not.toContain("hunter2");
    expect(text).not.toContain("victim@example.test");
    expect(text).not.toContain("stack");
    expect(text).not.toContain("all-exceptions.filter.spec");
  });

  it("does not leak internal details even when NODE_ENV is development", () => {
    vi.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);
    const previous = process.env.NODE_ENV;
    process.env.NODE_ENV = "development";
    try {
      const result = runFilter(new Error("internal-detail-development"));
      expect(JSON.stringify(result.body)).not.toContain(
        "internal-detail-development",
      );
    } finally {
      process.env.NODE_ENV = previous;
    }
  });

  it("does nothing when response headers were already sent", () => {
    const result = runFilter(new AppError("NOT_FOUND"), { headersSent: true });
    expect(result.jsonCalls).toBe(0);
  });
});
