/** @vitest-environment jsdom */
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import { AuthMeSchema } from "@sms/contracts/auth";
import {
  ApiError,
  apiRequest,
  apiRequestIdempotent,
  resetCsrfTokenCache,
} from "@/lib/api/client";
import { mapApiError } from "@/lib/api/error-mapping";

const API = "http://localhost:4000/api/v1";

const server = setupServer();

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

beforeEach(() => {
  document.cookie = "sms_csrf=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/";
  resetCsrfTokenCache();
});

const meta = { requestId: "req-test" };

function apiError(
  status: number,
  code: string,
  extra: {
    fieldErrors?: Record<string, string>;
    headers?: Record<string, string>;
  } = {},
) {
  return HttpResponse.json(
    {
      error: {
        code,
        message: "error message",
        ...(extra.fieldErrors ? { fieldErrors: extra.fieldErrors } : {}),
      },
      meta,
    },
    { status, headers: extra.headers },
  );
}

describe("apiRequest — envelope & schemas", () => {
  it("unwraps the success envelope and validates with a Zod schema", async () => {
    const me = {
      user: {
        id: "0190a5f0-0000-7000-8000-000000000001",
        email: "a@b.test",
        name: "A",
        locale: "bn",
        emailVerified: true,
        platformRole: "none",
      },
      memberships: [],
      activeSchoolId: null,
      permissions: [],
      support: null,
    };
    server.use(
      http.get(`${API}/auth/me`, () => HttpResponse.json({ data: me, meta })),
    );
    const result = await apiRequest("/auth/me", { schema: AuthMeSchema });
    expect(result).toEqual(me);
  });

  it("turns a failure envelope into a typed ApiError", async () => {
    server.use(
      http.post(`${API}/auth/login`, () =>
        apiError(422, "VALIDATION_ERROR", {
          fieldErrors: { email: "Enter a valid email address." },
        }),
      ),
    );
    document.cookie = "sms_csrf=csrf-1; path=/";
    const error = await apiRequest("/auth/login", {
      method: "POST",
      body: {},
    }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ApiError);
    const apiErr = error as ApiError;
    expect(apiErr.status).toBe(422);
    expect(apiErr.code).toBe("VALIDATION_ERROR");
    expect(apiErr.fieldErrors).toEqual({
      email: "Enter a valid email address.",
    });
    expect(apiErr.requestId).toBe("req-test");
  });

  it("decodes Retry-After into retryAfterSeconds", async () => {
    server.use(
      http.post(`${API}/auth/login`, () =>
        apiError(429, "RATE_LIMITED", { headers: { "Retry-After": "42" } }),
      ),
    );
    document.cookie = "sms_csrf=csrf-1; path=/";
    const error = (await apiRequest("/auth/login", {
      method: "POST",
      body: {},
    }).catch((caught: unknown) => caught)) as ApiError;
    expect(error.code).toBe("RATE_LIMITED");
    expect(error.retryAfterSeconds).toBe(42);
  });

  it("wraps network failures in an ApiError with network=true", async () => {
    server.use(http.get(`${API}/auth/me`, () => HttpResponse.error()));
    const error = (await apiRequest("/auth/me").catch(
      (caught: unknown) => caught,
    )) as ApiError;
    expect(error).toBeInstanceOf(ApiError);
    expect(error.network).toBe(true);
    expect(error.status).toBe(0);
  });
});

describe("apiRequest — CSRF double submit", () => {
  it("fetches /auth/csrf when the cookie is missing and sends X-CSRF-Token", async () => {
    let csrfCalls = 0;
    let received: string | null = null;
    server.use(
      http.get(`${API}/auth/csrf`, () => {
        csrfCalls += 1;
        return HttpResponse.json({
          data: { csrfToken: "csrf-from-server" },
          meta,
        });
      }),
      http.post(`${API}/auth/logout`, ({ request }) => {
        received = request.headers.get("x-csrf-token");
        return HttpResponse.json({ data: { status: "revoked" }, meta });
      }),
    );
    await apiRequest("/auth/logout", { method: "POST" });
    expect(csrfCalls).toBe(1);
    expect(received).toBe("csrf-from-server");
  });

  it("reuses the sms_csrf cookie without calling /auth/csrf", async () => {
    document.cookie = "sms_csrf=cookie-token; path=/";
    let csrfCalls = 0;
    let received: string | null = null;
    server.use(
      http.get(`${API}/auth/csrf`, () => {
        csrfCalls += 1;
        return HttpResponse.json({ data: { csrfToken: "unused" }, meta });
      }),
      http.post(`${API}/auth/logout`, ({ request }) => {
        received = request.headers.get("x-csrf-token");
        return HttpResponse.json({ data: { status: "revoked" }, meta });
      }),
    );
    await apiRequest("/auth/logout", { method: "POST" });
    expect(csrfCalls).toBe(0);
    expect(received).toBe("cookie-token");
  });

  it("does not send CSRF headers on safe GET requests", async () => {
    let received: string | null = null;
    server.use(
      http.get(`${API}/auth/me`, ({ request }) => {
        received = request.headers.get("x-csrf-token");
        return HttpResponse.json({ data: {}, meta });
      }),
    );
    await apiRequest("/auth/me");
    expect(received).toBeNull();
  });
});

describe("apiRequestIdempotent — key reuse on retry", () => {
  it("reuses one Idempotency-Key when a network failure is retried", async () => {
    document.cookie = "sms_csrf=csrf-1; path=/";
    const keys: string[] = [];
    let attempts = 0;
    server.use(
      http.post(`${API}/fees/payments`, ({ request }) => {
        keys.push(request.headers.get("idempotency-key") ?? "");
        attempts += 1;
        if (attempts === 1) return HttpResponse.error();
        return HttpResponse.json({ data: { id: "payment-1" }, meta });
      }),
    );
    const result = await apiRequestIdempotent<{ id: string }>(
      "/fees/payments",
      {
        method: "POST",
        body: { amount: "100.00" },
      },
    );
    expect(result).toEqual({ id: "payment-1" });
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBeTruthy();
    expect(keys[0]).toBe(keys[1]);
  });

  it("does not retry 4xx validation failures", async () => {
    document.cookie = "sms_csrf=csrf-1; path=/";
    let attempts = 0;
    server.use(
      http.post(`${API}/fees/payments`, () => {
        attempts += 1;
        return apiError(422, "VALIDATION_ERROR");
      }),
    );
    await expect(
      apiRequestIdempotent("/fees/payments", { method: "POST", body: {} }),
    ).rejects.toMatchObject({ status: 422 });
    expect(attempts).toBe(1);
  });
});

describe("mapApiError — AppFlow §1.3 rows", () => {
  const err = (
    status: number,
    code: Parameters<typeof apiError>[1],
    extra?: Partial<ApiErrorInit>,
  ) => new ApiError("m", { status, code: code as ApiError["code"], ...extra });

  type ApiErrorInit = ConstructorParameters<typeof ApiError>[1];

  it("401 UNAUTHENTICATED → /login?next=…, clears me, shows session-expired toast", () => {
    const action = mapApiError(err(401, "UNAUTHENTICATED"), {
      level: "page",
      nextPath: "/app/students",
    });
    expect(action).toEqual({
      kind: "redirect",
      to: "/login?next=%2Fapp%2Fstudents",
      clearMe: true,
      toastKey: "api.sessionExpired",
    });
    expect(
      mapApiError(err(401, "UNAUTHENTICATED"), {
        nextPath: "//evil.example/x",
      }),
    ).toMatchObject({ to: "/login" });
  });

  it("403 FORBIDDEN → /403 at page level, toast at action level", () => {
    expect(mapApiError(err(403, "FORBIDDEN"), { level: "page" })).toEqual({
      kind: "redirect",
      to: "/403",
      clearMe: false,
    });
    expect(mapApiError(err(403, "FORBIDDEN"), { level: "action" })).toEqual({
      kind: "toast",
      messageKey: "api.noPermission",
    });
  });

  it("403 EMAIL_NOT_VERIFIED → /verify-email", () => {
    expect(mapApiError(err(403, "EMAIL_NOT_VERIFIED"))).toEqual({
      kind: "redirect",
      to: "/verify-email",
      clearMe: false,
    });
  });

  it("404 NOT_FOUND → /404 at page level", () => {
    expect(mapApiError(err(404, "NOT_FOUND"), { level: "page" })).toEqual({
      kind: "redirect",
      to: "/404",
      clearMe: false,
    });
  });

  it("409 CONFLICT → inline conflict message", () => {
    expect(mapApiError(err(409, "CONFLICT"))).toEqual({
      kind: "conflict",
      messageKey: "api.conflict",
    });
  });

  it("413/415 → file errors", () => {
    expect(mapApiError(err(413, "PAYLOAD_TOO_LARGE"))).toEqual({
      kind: "file-error",
      reason: "too-large",
    });
    expect(mapApiError(err(415, "UNSUPPORTED_MEDIA_TYPE"))).toEqual({
      kind: "file-error",
      reason: "unsupported",
    });
  });

  it("422 VALIDATION_ERROR → field errors", () => {
    expect(
      mapApiError(
        err(422, "VALIDATION_ERROR", { fieldErrors: { email: "bad" } }),
      ),
    ).toEqual({ kind: "field-errors", fieldErrors: { email: "bad" } });
  });

  it("429 RATE_LIMITED → countdown seconds", () => {
    expect(
      mapApiError(err(429, "RATE_LIMITED", { retryAfterSeconds: 30 })),
    ).toEqual({ kind: "rate-limited", retryAfterSeconds: 30 });
  });

  it("5xx and network errors → ErrorState (page) or toast (action)", () => {
    expect(mapApiError(err(500, "INTERNAL_ERROR"), { level: "page" })).toEqual({
      kind: "error-state",
      messageKey: "api.unexpected",
    });
    expect(
      mapApiError(err(500, "INTERNAL_ERROR"), { level: "action" }),
    ).toEqual({
      kind: "toast",
      messageKey: "api.unexpected",
    });
    expect(err(0, "INTERNAL_ERROR", { network: true })).toBeTruthy();
    expect(
      mapApiError(
        new ApiError("offline", {
          status: 0,
          code: "INTERNAL_ERROR",
          network: true,
        }),
        { level: "page" },
      ),
    ).toEqual({ kind: "error-state", messageKey: "api.offline" });
    expect(
      mapApiError(
        new ApiError("offline", {
          status: 0,
          code: "INTERNAL_ERROR",
          network: true,
        }),
        { level: "action" },
      ),
    ).toEqual({ kind: "network", messageKey: "api.offline" });
  });
});
