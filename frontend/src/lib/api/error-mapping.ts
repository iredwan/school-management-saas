import { ApiError } from "./client";

/**
 * Global API error → UI mapping (AppFlow §1.3).
 * `mapApiError` is a pure function so every row is unit-tested; the caller
 * (hooks / pages) executes the returned action.
 */

export type ApiErrorLevel = "page" | "action";

export type ApiErrorAction =
  | {
      kind: "redirect";
      to: string;
      clearMe: boolean;
      toastKey?: string;
    }
  | { kind: "toast"; messageKey: string }
  | { kind: "field-errors"; fieldErrors: Record<string, string> }
  | { kind: "conflict"; messageKey: string }
  | { kind: "file-error"; reason: "too-large" | "unsupported" }
  | { kind: "rate-limited"; retryAfterSeconds: number }
  | { kind: "error-state"; messageKey: string }
  | { kind: "network"; messageKey: string };

export interface MapApiErrorOptions {
  level?: ApiErrorLevel;
  /** Current path, used for `?next=` on the login redirect. */
  nextPath?: string;
}

function loginRedirect(nextPath?: string): string {
  if (!nextPath) return "/login";
  const safeNext =
    nextPath.startsWith("/") && !nextPath.startsWith("//")
      ? nextPath
      : undefined;
  return safeNext ? `/login?next=${encodeURIComponent(safeNext)}` : "/login";
}

export function mapApiError(
  error: ApiError,
  options: MapApiErrorOptions = {},
): ApiErrorAction {
  const level = options.level ?? "page";

  if (error.network) {
    return level === "page"
      ? { kind: "error-state", messageKey: "api.offline" }
      : { kind: "network", messageKey: "api.offline" };
  }

  if (error.status === 401 || error.code === "UNAUTHENTICATED") {
    return {
      kind: "redirect",
      to: loginRedirect(options.nextPath),
      clearMe: true,
      toastKey: "api.sessionExpired",
    };
  }

  if (error.code === "EMAIL_NOT_VERIFIED") {
    return { kind: "redirect", to: "/verify-email", clearMe: false };
  }

  if (error.status === 403 || error.code === "FORBIDDEN") {
    return level === "page"
      ? { kind: "redirect", to: "/403", clearMe: false }
      : { kind: "toast", messageKey: "api.noPermission" };
  }

  if (error.status === 404 || error.code === "NOT_FOUND") {
    return level === "page"
      ? { kind: "redirect", to: "/404", clearMe: false }
      : { kind: "toast", messageKey: "api.unexpected" };
  }

  if (error.status === 409 || error.code === "CONFLICT") {
    return { kind: "conflict", messageKey: "api.conflict" };
  }

  if (error.status === 413 || error.code === "PAYLOAD_TOO_LARGE") {
    return { kind: "file-error", reason: "too-large" };
  }

  if (error.status === 415 || error.code === "UNSUPPORTED_MEDIA_TYPE") {
    return { kind: "file-error", reason: "unsupported" };
  }

  if (error.status === 422 || error.code === "VALIDATION_ERROR") {
    return { kind: "field-errors", fieldErrors: error.fieldErrors ?? {} };
  }

  if (error.status === 429 || error.code === "RATE_LIMITED") {
    return {
      kind: "rate-limited",
      retryAfterSeconds: error.retryAfterSeconds ?? 60,
    };
  }

  return level === "page"
    ? { kind: "error-state", messageKey: "api.unexpected" }
    : { kind: "toast", messageKey: "api.unexpected" };
}
