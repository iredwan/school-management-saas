import {
  Inject,
  Injectable,
  type CanActivate,
  type ExecutionContext,
} from "@nestjs/common";
import { timingSafeEqual } from "node:crypto";
import type { Request } from "express";
import { APP_CONFIG, type AppConfig } from "../../../config/env.schema.js";
import { AppError } from "../../../common/errors/app-error.js";
import {
  CSRF_COOKIE_NAME,
  CSRF_HEADER_NAME,
  isValidCsrfToken,
} from "../session/session-cookie.js";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

function constantTimeStringEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

/**
 * Global CSRF guard (P3-06, TRD §3.6, S-08): every state-changing request
 * must carry a matching double-submit token (`X-CSRF-Token` header ==
 * `sms_csrf` cookie, both issued by `GET /auth/csrf`) and, when the browser
 * sends an `Origin`/`Referer`, that origin must be in the CORS allow-list.
 * Safe methods (GET/HEAD/OPTIONS) pass — GET handlers never mutate state.
 */
@Injectable()
export class CsrfGuard implements CanActivate {
  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    const method = request.method.toUpperCase();
    if (SAFE_METHODS.has(method)) return true;

    this.assertAllowedOrigin(request);

    const rawHeader = request.headers[CSRF_HEADER_NAME];
    const hVal = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
    const jar = request.cookies as Record<string, unknown> | undefined;
    const cVal = jar?.[CSRF_COOKIE_NAME];

    if (!isValidCsrfToken(hVal) || !isValidCsrfToken(cVal)) {
      throw new AppError("FORBIDDEN", "Missing or invalid CSRF value.");
    }
    if (!constantTimeStringEqual(hVal, cVal)) {
      throw new AppError("FORBIDDEN", "Invalid CSRF value.");
    }
    return true;
  }

  private assertAllowedOrigin(request: Request): void {
    const origin = request.headers.origin;
    if (typeof origin === "string" && origin.length > 0) {
      if (!this.config.CORS_ALLOWED_ORIGINS.includes(origin)) {
        throw new AppError("FORBIDDEN", "Request origin is not allowed.");
      }
      return;
    }
    const referer = request.headers.referer;
    if (typeof referer === "string" && referer.length > 0) {
      let refererOrigin: string;
      try {
        refererOrigin = new URL(referer).origin;
      } catch {
        throw new AppError("FORBIDDEN", "Request origin is not allowed.");
      }
      if (!this.config.CORS_ALLOWED_ORIGINS.includes(refererOrigin)) {
        throw new AppError("FORBIDDEN", "Request origin is not allowed.");
      }
    }
  }
}
