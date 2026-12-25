import { NextResponse, type NextRequest } from "next/server";

/**
 * Route pre-guard + CSP nonce (AppFlow §1.1, TRD §4).
 * This only checks whether a session cookie exists; the authoritative check
 * is `GET /auth/me` in the app shell. Auth pages are never bounced away on
 * cookie presence alone: a revoked (e.g. after password reset) but still
 * present HttpOnly cookie would otherwise trap the browser in a redirect.
 */

export const SESSION_COOKIES = ["__Host-sms_sid", "sms_sid"] as const;
export const PROTECTED_PREFIXES = [
  "/app",
  "/platform",
  "/select-school",
  "/no-school",
  "/suspended",
] as const;

export function isProtectedPath(pathname: string): boolean {
  return PROTECTED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

function apiOrigin(): string {
  const base =
    process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:4000/api/v1";
  try {
    return new URL(base).origin;
  } catch {
    return "http://localhost:4000";
  }
}

export function buildCsp(
  nonce: string,
  options: { dev: boolean; apiOrigin: string },
): string {
  const scriptSrc = [
    "'self'",
    `'nonce-${nonce}'`,
    "'strict-dynamic'",
    options.dev ? "'unsafe-eval'" : "",
  ]
    .filter(Boolean)
    .join(" ");
  const connectSrc = ["'self'", options.apiOrigin, options.dev ? "ws:" : ""]
    .filter(Boolean)
    .join(" ");

  return [
    "default-src 'self'",
    `script-src ${scriptSrc}`,
    // FileDropzone's image-compression worker is created from a blob: URL
    // (P6-07); the worker then imports its script from 'self'.
    "worker-src 'self' blob:",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    `connect-src ${connectSrc}`,
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
  ].join("; ");
}

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const hasSession = SESSION_COOKIES.some((name) =>
    Boolean(request.cookies.get(name)?.value),
  );

  if (!hasSession && isProtectedPath(pathname)) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    url.searchParams.set("next", `${pathname}${search}`);
    return NextResponse.redirect(url);
  }

  const nonce = crypto.randomUUID().replace(/-/g, "");
  const csp = buildCsp(nonce, {
    dev: process.env.NODE_ENV !== "production",
    apiOrigin: apiOrigin(),
  });

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("content-security-policy", csp);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("content-security-policy", csp);
  response.headers.set("x-nonce", nonce);
  return response;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|theme-init.js|.*\\.(?:png|jpg|jpeg|svg|webp|ico|woff2?)$).*)",
  ],
};
