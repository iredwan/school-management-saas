import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { buildCsp, isProtectedPath, proxy } from "@/proxy";

function makeRequest(path: string, cookie?: string): NextRequest {
  return new NextRequest(`http://localhost:3000${path}`, {
    headers: cookie ? { cookie } : undefined,
  });
}

describe("proxy.ts route pre-guard", () => {
  it("classifies protected paths", () => {
    expect(isProtectedPath("/app")).toBe(true);
    expect(isProtectedPath("/app/dashboard")).toBe(true);
    expect(isProtectedPath("/select-school")).toBe(true);
    expect(isProtectedPath("/no-school")).toBe(true);
    expect(isProtectedPath("/suspended")).toBe(true);
    expect(isProtectedPath("/login")).toBe(false);
    expect(isProtectedPath("/apples")).toBe(false);
  });

  it("redirects an unauthenticated protected request to /login?next=…", () => {
    const response = proxy(makeRequest("/app/students?page=2"));
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(
      "http://localhost:3000/login?next=%2Fapp%2Fstudents%3Fpage%3D2",
    );
  });

  it("lets a request through when the session cookie exists and sets a CSP nonce", () => {
    const response = proxy(makeRequest("/app/dashboard", "sms_sid=abc"));
    expect(response.status).toBe(200);
    const csp = response.headers.get("content-security-policy") ?? "";
    const nonce = response.headers.get("x-nonce");
    expect(nonce).toBeTruthy();
    expect(csp).toContain(`'nonce-${nonce}'`);
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("http://localhost:4000");
  });

  it("accepts the production __Host- cookie", () => {
    const response = proxy(makeRequest("/app/dashboard", "__Host-sms_sid=abc"));
    expect(response.status).toBe(200);
  });

  it("never bounces auth pages on cookie presence alone (stale cookie after reset)", () => {
    const login = proxy(makeRequest("/login", "sms_sid=stale"));
    expect(login.status).toBe(200);
    const register = proxy(makeRequest("/register", "sms_sid=stale"));
    expect(register.status).toBe(200);
  });

  it("leaves public pages alone", () => {
    const response = proxy(makeRequest("/login"));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-security-policy")).toContain(
      "script-src",
    );
  });

  it("buildCsp switches unsafe-eval on only in dev", () => {
    const dev = buildCsp("n1", { dev: true, apiOrigin: "http://api.test" });
    const prod = buildCsp("n1", { dev: false, apiOrigin: "http://api.test" });
    expect(dev).toContain("'unsafe-eval'");
    expect(prod).not.toContain("'unsafe-eval'");
    expect(dev).toContain("http://api.test");
    expect(prod).toContain("strict-dynamic");
  });

  it("allows the blob: compression worker but no remote worker scripts (P6-07)", () => {
    const prod = buildCsp("n1", { dev: false, apiOrigin: "http://api.test" });
    expect(prod).toContain("worker-src 'self' blob:");
    expect(prod).not.toMatch(/worker-src[^;]*(?:https?:|\*)/);
  });
});
