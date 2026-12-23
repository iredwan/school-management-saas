import { describe, expect, it } from "vitest";
import { testConfig } from "../../../config/test-config.js";
import {
  CSRF_COOKIE_NAME,
  clearSessionCookie,
  ensureCsrfCookie,
  generateCsrfToken,
  isValidCsrfToken,
  readSessionToken,
  SESSION_COOKIE_DEV,
  SESSION_COOKIE_PROD,
  setSessionCookie,
} from "./session-cookie.js";
import {
  generateSessionToken,
  hashCsrfSecret,
  hashSessionToken,
  truncateUserAgent,
} from "./session.service.js";

// P3-05 unit: token primitives and cookie helpers (no database).

interface CookieCall {
  name: string;
  value: string;
  options: Record<string, unknown>;
}

function fakeResponse(): {
  res: Parameters<typeof setSessionCookie>[0];
  cookies: CookieCall[];
  cleared: Array<{ name: string; options: Record<string, unknown> }>;
} {
  const cookies: CookieCall[] = [];
  const cleared: Array<{ name: string; options: Record<string, unknown> }> = [];
  const res = {
    cookie(name: string, value: string, options: Record<string, unknown>) {
      cookies.push({ name, value, options });
      return this;
    },
    clearCookie(name: string, options: Record<string, unknown>) {
      cleared.push({ name, options });
      return this;
    },
  } as unknown as Parameters<typeof setSessionCookie>[0];
  return { res, cookies, cleared };
}

describe("P3-05: session token primitives", () => {
  it("generates unique 256-bit base64url tokens", () => {
    const tokens = new Set<string>();
    for (let i = 0; i < 50; i += 1) {
      const token = generateSessionToken();
      expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      tokens.add(token);
    }
    expect(tokens.size).toBe(50);
  });

  it("hashes tokens with sha256 (never stores the raw token)", () => {
    const token = generateSessionToken();
    const hash = hashSessionToken(token);
    expect(hash.length).toBe(32);
    expect(hash.equals(hashSessionToken(token))).toBe(true);
    expect(hash.toString("base64url")).not.toBe(token);
    const csrfHash = hashCsrfSecret(token);
    expect(csrfHash.length).toBe(32);
    expect(csrfHash.equals(hash)).toBe(true);
  });

  it("truncates user agents to 200 chars and normalises empties", () => {
    expect(truncateUserAgent(null)).toBeNull();
    expect(truncateUserAgent("")).toBeNull();
    expect(truncateUserAgent("Mozilla/5.0")).toBe("Mozilla/5.0");
    expect(truncateUserAgent("a".repeat(300))).toHaveLength(200);
  });
});

describe("P3-05: session and CSRF cookie helpers", () => {
  it("sets the dev session cookie as HttpOnly/SameSite=Lax/Path=/", () => {
    const config = testConfig();
    const { res, cookies } = fakeResponse();
    setSessionCookie(res, config, "token-value", {
      rememberMe: false,
      maxAgeMs: 12 * 3600_000,
    });
    expect(cookies).toHaveLength(1);
    expect(cookies[0]?.name).toBe(SESSION_COOKIE_DEV);
    expect(cookies[0]?.options).toMatchObject({
      httpOnly: true,
      secure: false,
      sameSite: "lax",
      path: "/",
    });
    expect(cookies[0]?.options.maxAge).toBeUndefined();
  });

  it("uses __Host- + Secure in production and adds maxAge for rememberMe", () => {
    const config = testConfig({ NODE_ENV: "production" });
    const { res, cookies, cleared } = fakeResponse();
    setSessionCookie(res, config, "token-value", {
      rememberMe: true,
      maxAgeMs: 14 * 24 * 3600_000,
    });
    expect(cookies[0]?.name).toBe(SESSION_COOKIE_PROD);
    expect(cookies[0]?.options).toMatchObject({
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      path: "/",
      maxAge: 14 * 24 * 3600_000,
    });
    expect(cookies[0]?.options.domain).toBeUndefined();

    clearSessionCookie(res, config);
    expect(cleared[0]?.name).toBe(SESSION_COOKIE_PROD);
    expect(cleared[0]?.options).toMatchObject({ secure: true, path: "/" });
  });

  it("reads the session token from parsed cookies", () => {
    const config = testConfig();
    const req = {
      cookies: { [SESSION_COOKIE_DEV]: "cookie-token" },
    } as unknown as Parameters<typeof readSessionToken>[0];
    expect(readSessionToken(req, config)).toBe("cookie-token");
    expect(
      readSessionToken({ cookies: {} } as unknown as typeof req, config),
    ).toBeUndefined();
  });

  it("generates and reuses the double-submit CSRF cookie", () => {
    const config = testConfig();
    const { res, cookies } = fakeResponse();
    const req = { cookies: {} } as unknown as Parameters<
      typeof ensureCsrfCookie
    >[0];
    const token = ensureCsrfCookie(req, res, config);
    expect(isValidCsrfToken(token)).toBe(true);
    expect(cookies[0]?.name).toBe(CSRF_COOKIE_NAME);
    expect(cookies[0]?.value).toBe(token);
    expect(cookies[0]?.options).toMatchObject({
      httpOnly: false,
      sameSite: "lax",
      path: "/",
    });

    // Reuses an existing valid cookie without setting a new one.
    const { res: res2, cookies: cookies2 } = fakeResponse();
    const existingReq = {
      cookies: { [CSRF_COOKIE_NAME]: token },
    } as unknown as Parameters<typeof ensureCsrfCookie>[0];
    expect(ensureCsrfCookie(existingReq, res2, config)).toBe(token);
    expect(cookies2).toHaveLength(0);

    // A malformed cookie is replaced.
    const { res: res3, cookies: cookies3 } = fakeResponse();
    const badReq = {
      cookies: { [CSRF_COOKIE_NAME]: "short" },
    } as unknown as Parameters<typeof ensureCsrfCookie>[0];
    expect(ensureCsrfCookie(badReq, res3, config)).not.toBe("short");
    expect(cookies3).toHaveLength(1);
  });

  it("validates CSRF token shape", () => {
    expect(isValidCsrfToken(generateCsrfToken())).toBe(true);
    expect(isValidCsrfToken("short")).toBe(false);
    expect(isValidCsrfToken("has space inside the token value")).toBe(false);
    expect(isValidCsrfToken(123)).toBe(false);
  });
});
