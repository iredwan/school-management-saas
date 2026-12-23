import type { ZodType } from "zod";
import type { ErrorCode, FieldErrors } from "@sms/contracts/errors";

/**
 * Single fetch wrapper for the NestJS API (TRD §4, AppFlow §1.3).
 * - `credentials: "include"` (server-side session cookie)
 * - double-submit CSRF: `X-CSRF-Token` from the `sms_csrf` cookie (fetched
 *   from `GET /auth/csrf` first when missing)
 * - success envelope `{ data, meta }` unwrapped; failure envelope turned into
 *   a typed `ApiError`
 * - optional `Idempotency-Key` (reused across retries by `apiRequestIdempotent`)
 */

export const API_BASE_URL = (
  process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:4000/api/v1"
).replace(/\/+$/, "");

export const CSRF_COOKIE = "sms_csrf";
export const CSRF_HEADER = "X-CSRF-Token";
export const IDEMPOTENCY_HEADER = "Idempotency-Key";
export const SESSION_COOKIE = "sms_sid";
export const HOST_SESSION_COOKIE = "__Host-sms_sid";

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export interface ApiErrorInit {
  status: number;
  code: ErrorCode;
  fieldErrors?: FieldErrors;
  requestId?: string;
  retryAfterSeconds?: number;
  network?: boolean;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: ErrorCode;
  readonly fieldErrors?: FieldErrors;
  readonly requestId?: string;
  readonly retryAfterSeconds?: number;
  readonly network: boolean;

  constructor(message: string, init: ApiErrorInit) {
    super(message);
    this.name = "ApiError";
    this.status = init.status;
    this.code = init.code;
    this.fieldErrors = init.fieldErrors;
    this.requestId = init.requestId;
    this.retryAfterSeconds = init.retryAfterSeconds;
    this.network = init.network ?? false;
  }
}

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface ApiRequestOptions<T> {
  method?: HttpMethod;
  body?: unknown;
  /** Validates the unwrapped `data` payload. */
  schema?: ZodType<T>;
  idempotencyKey?: string;
  signal?: AbortSignal;
  /** Injectable for tests. */
  fetchImpl?: typeof fetch;
}

let csrfTokenCache: string | undefined;

export function resetCsrfTokenCache(): void {
  csrfTokenCache = undefined;
}

export function readCookie(name: string): string | undefined {
  if (typeof document === "undefined") return undefined;
  const match = new RegExp(`(?:^|;\\s*)${name}=([^;]*)`).exec(document.cookie);
  return match?.[1] ? decodeURIComponent(match[1]) : undefined;
}

function resolveFetch(fetchImpl?: typeof fetch): typeof fetch {
  return fetchImpl ?? fetch;
}

async function ensureCsrfToken(
  fetchImpl: typeof fetch,
): Promise<string | undefined> {
  const fromCookie = readCookie(CSRF_COOKIE);
  if (fromCookie) return fromCookie;
  if (csrfTokenCache) return csrfTokenCache;

  const response = await fetchImpl(`${API_BASE_URL}/auth/csrf`, {
    method: "GET",
    credentials: "include",
    headers: { Accept: "application/json" },
  });
  if (!response.ok) return undefined;
  const payload = (await response.json().catch(() => undefined)) as
    { data?: { csrfToken?: unknown } } | undefined;
  const token = payload?.data?.csrfToken;
  if (typeof token === "string" && token.length > 0) {
    csrfTokenCache = token;
    return token;
  }
  return readCookie(CSRF_COOKIE);
}

export function createIdempotencyKey(): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return crypto.randomUUID();
  }
  return `idem-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function parseRetryAfter(header: string | null): number | undefined {
  if (!header) return undefined;
  const seconds = Number.parseInt(header, 10);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds;
  const date = Date.parse(header);
  if (Number.isFinite(date)) {
    return Math.max(0, Math.ceil((date - Date.now()) / 1000));
  }
  return undefined;
}

async function toApiError(response: Response): Promise<ApiError> {
  const payload = (await response.json().catch(() => undefined)) as
    | {
        error?: {
          code?: unknown;
          message?: unknown;
          fieldErrors?: unknown;
        };
        meta?: { requestId?: unknown };
      }
    | undefined;

  const code =
    typeof payload?.error?.code === "string"
      ? (payload.error.code as ErrorCode)
      : ("INTERNAL_ERROR" as ErrorCode);
  const message =
    typeof payload?.error?.message === "string"
      ? payload.error.message
      : `Request failed (${response.status})`;
  const fieldErrors =
    payload?.error?.fieldErrors && typeof payload.error.fieldErrors === "object"
      ? (payload.error.fieldErrors as FieldErrors)
      : undefined;
  const requestId =
    typeof payload?.meta?.requestId === "string"
      ? payload.meta.requestId
      : (response.headers.get("x-request-id") ?? undefined);

  return new ApiError(message, {
    status: response.status,
    code,
    fieldErrors,
    requestId,
    retryAfterSeconds: parseRetryAfter(response.headers.get("retry-after")),
  });
}

export async function apiRequest<T = void>(
  path: string,
  options: ApiRequestOptions<T> = {},
): Promise<T> {
  const fetchImpl = resolveFetch(options.fetchImpl);
  const method: HttpMethod = options.method ?? "GET";
  const headers: Record<string, string> = { Accept: "application/json" };

  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  if (MUTATING_METHODS.has(method)) {
    const csrf = await ensureCsrfToken(fetchImpl);
    if (csrf) headers[CSRF_HEADER] = csrf;
  }
  if (options.idempotencyKey) {
    headers[IDEMPOTENCY_HEADER] = options.idempotencyKey;
  }

  let response: Response;
  try {
    response = await fetchImpl(`${API_BASE_URL}${path}`, {
      method,
      headers,
      credentials: "include",
      cache: "no-store",
      body:
        options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: options.signal,
    });
  } catch (cause) {
    throw new ApiError("Couldn't reach the server", {
      status: 0,
      code: "INTERNAL_ERROR",
      network: true,
      ...(cause instanceof Error ? { requestId: undefined } : {}),
    });
  }

  if (!response.ok) {
    throw await toApiError(response);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  const payload = (await response.json().catch(() => undefined)) as
    { data?: unknown } | undefined;
  const data = payload?.data;
  if (options.schema) {
    return options.schema.parse(data);
  }
  return data as T;
}

/**
 * For opted-in mutations (payment create, invoice generation, promotion
 * execute, export create): one `Idempotency-Key` per submit attempt, reused by
 * the single automatic retry on network failure / 5xx (AppFlow §1.3).
 */
export async function apiRequestIdempotent<T = void>(
  path: string,
  options: Omit<ApiRequestOptions<T>, "idempotencyKey"> = {},
): Promise<T> {
  const idempotencyKey = createIdempotencyKey();
  try {
    return await apiRequest<T>(path, { ...options, idempotencyKey });
  } catch (error) {
    const retryable =
      error instanceof ApiError &&
      (error.network || error.status >= 500) &&
      !options.signal?.aborted;
    if (!retryable) throw error;
    return await apiRequest<T>(path, { ...options, idempotencyKey });
  }
}
