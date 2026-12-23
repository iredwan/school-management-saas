import type { ErrorCode } from "@sms/contracts";

/**
 * Application error with a stable code from `@sms/contracts/errors` (P2-04,
 * TRD §3.5). Services throw `AppError`; `AllExceptionsFilter` turns it into
 * the standard error envelope.
 */
export const ERROR_CODE_HTTP_STATUS: Readonly<Record<ErrorCode, number>> = {
  VALIDATION_ERROR: 422,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  EMAIL_NOT_VERIFIED: 403,
  OTP_INVALID: 422,
  OTP_EXPIRED: 422,
  RATE_LIMITED: 429,
  PAYLOAD_TOO_LARGE: 413,
  UNSUPPORTED_MEDIA_TYPE: 415,
  INTERNAL_ERROR: 500,
};

export const DEFAULT_ERROR_MESSAGES: Readonly<Record<ErrorCode, string>> = {
  VALIDATION_ERROR: "Submitted data is invalid.",
  UNAUTHENTICATED: "Authentication is required.",
  FORBIDDEN: "You don't have permission to do that.",
  NOT_FOUND: "Resource not found.",
  CONFLICT: "The resource was changed by someone else. Reload and try again.",
  EMAIL_NOT_VERIFIED: "Verify your email address to continue.",
  OTP_INVALID: "The verification code is incorrect.",
  OTP_EXPIRED: "The verification code has expired.",
  RATE_LIMITED: "Too many requests. Try again later.",
  PAYLOAD_TOO_LARGE: "The request body is too large.",
  UNSUPPORTED_MEDIA_TYPE: "Unsupported media type.",
  INTERNAL_ERROR: "Something went wrong.",
};

/** Maps a plain HTTP status to the stable error code. */
export function statusToErrorCode(status: number): ErrorCode {
  switch (status) {
    case 400:
    case 422:
      return "VALIDATION_ERROR";
    case 401:
      return "UNAUTHENTICATED";
    case 403:
      return "FORBIDDEN";
    case 404:
      return "NOT_FOUND";
    case 409:
      return "CONFLICT";
    case 413:
      return "PAYLOAD_TOO_LARGE";
    case 415:
      return "UNSUPPORTED_MEDIA_TYPE";
    case 429:
      return "RATE_LIMITED";
    default:
      return status >= 400 && status < 500
        ? "VALIDATION_ERROR"
        : "INTERNAL_ERROR";
  }
}

export interface AppErrorOptions {
  readonly httpStatus?: number;
  readonly fieldErrors?: Readonly<Record<string, string>>;
}

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly httpStatus: number;
  readonly fieldErrors?: Record<string, string>;

  constructor(
    code: ErrorCode,
    message?: string,
    options: AppErrorOptions = {},
  ) {
    super(message ?? DEFAULT_ERROR_MESSAGES[code] ?? "Request failed.");
    this.name = "AppError";
    this.code = code;
    this.httpStatus = options.httpStatus ?? ERROR_CODE_HTTP_STATUS[code] ?? 500;
    if (options.fieldErrors !== undefined) {
      this.fieldErrors = { ...options.fieldErrors };
    }
  }
}
