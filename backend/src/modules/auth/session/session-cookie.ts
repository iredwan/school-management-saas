import { randomBytes } from "node:crypto";
import type { Request, Response } from "express";
import type { AppConfig } from "../../../config/env.schema.js";

/** Session cookie names: `__Host-` prefix in production (TRD §3.6). */
export const SESSION_COOKIE_DEV = "sms_sid";
export const SESSION_COOKIE_PROD = "__Host-sms_sid";
export const CSRF_COOKIE_NAME = "sms_csrf";
export const CSRF_HEADER_NAME = "x-csrf-token";

const CSRF_TOKEN_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;

export function sessionCookieName(config: AppConfig): string {
  if (config.NODE_ENV === "production" && config.COOKIE_DOMAIN === undefined) {
    return SESSION_COOKIE_PROD;
  }
  return SESSION_COOKIE_DEV;
}

export interface SessionCookieOptions {
  readonly rememberMe: boolean;
  readonly maxAgeMs: number;
}

export function setSessionCookie(
  res: Response,
  config: AppConfig,
  token: string,
  options: SessionCookieOptions,
): void {
  const isProd = config.NODE_ENV === "production";
  const name = sessionCookieName(config);
  res.cookie(name, token, {
    httpOnly: true,
    secure: isProd,
    sameSite: config.COOKIE_SAME_SITE,
    path: "/",
    // __Host- cookies must not carry a Domain attribute.
    ...(name === SESSION_COOKIE_DEV && config.COOKIE_DOMAIN !== undefined
      ? { domain: config.COOKIE_DOMAIN }
      : {}),
    // Persistent only for "remember me"; otherwise a browser-session cookie
    // (server-side idle/absolute expiry is authoritative either way).
    ...(options.rememberMe ? { maxAge: options.maxAgeMs } : {}),
  });
}

export function clearSessionCookie(res: Response, config: AppConfig): void {
  const name = sessionCookieName(config);
  res.clearCookie(name, {
    httpOnly: true,
    secure: config.NODE_ENV === "production",
    sameSite: config.COOKIE_SAME_SITE,
    path: "/",
    ...(name === SESSION_COOKIE_DEV && config.COOKIE_DOMAIN !== undefined
      ? { domain: config.COOKIE_DOMAIN }
      : {}),
  });
}

export function readSessionToken(
  req: Request,
  config: AppConfig,
): string | undefined {
  const cookies = req.cookies as Record<string, unknown> | undefined;
  const value = cookies?.[sessionCookieName(config)];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

export function generateCsrfToken(): string {
  return randomBytes(32).toString("base64url");
}

export function isValidCsrfToken(value: unknown): value is string {
  return typeof value === "string" && CSRF_TOKEN_PATTERN.test(value);
}

/**
 * Ensures the double-submit CSRF cookie exists (GET /auth/csrf): reuses a
 * valid existing cookie value, otherwise creates a fresh random token and
 * sets the non-HttpOnly cookie. Never touches the database.
 */
export function ensureCsrfCookie(
  req: Request,
  res: Response,
  config: AppConfig,
): string {
  const cookies = req.cookies as Record<string, unknown> | undefined;
  const existing = cookies?.[CSRF_COOKIE_NAME];
  if (isValidCsrfToken(existing)) return existing;
  const token = generateCsrfToken();
  res.cookie(CSRF_COOKIE_NAME, token, {
    httpOnly: false,
    secure: config.NODE_ENV === "production",
    sameSite: config.COOKIE_SAME_SITE,
    path: "/",
    maxAge: 7 * 24 * 60 * 60 * 1000,
    ...(config.COOKIE_DOMAIN !== undefined
      ? { domain: config.COOKIE_DOMAIN }
      : {}),
  });
  return token;
}
