import type { INestApplication, NestInterceptor, Type } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import cookieParser from "cookie-parser";
import { json, urlencoded } from "express";
import helmet from "helmet";
import { AuditInterceptor } from "../common/audit/audit.interceptor.js";
import { AllExceptionsFilter } from "../common/errors/all-exceptions.filter.js";
import { IdempotencyInterceptor } from "../common/idempotency/idempotency.interceptor.js";
import { ResponseEnvelopeInterceptor } from "../common/http/response-envelope.interceptor.js";
import { createValidationPipe } from "../common/validation/validation.js";
import type { AppConfig } from "../config/env.schema.js";

/** JSON/urlencoded body limit (TRD §3.3 #2: 1 MB). */
export const BODY_LIMIT = "1mb";

/**
 * Applies the cross-cutting HTTP layer to a Nest application (P2-03, TRD
 * §3.3). Used by `main.ts` and by the e2e tests so both run the exact same
 * pipeline. Order: security headers → cookies → body-size limit → CORS →
 * (later tasks) validation / exception filter / envelope / throttling.
 */
export function configureApp(app: INestApplication, config: AppConfig): void {
  // Security headers (S-09). Helmet's defaults include HSTS, nosniff,
  // frame-ancestors/frame options, referrer policy and a self-only CSP.
  app.use(helmet());
  app.use(cookieParser());

  // Override the express body parsers with the explicit 1 MB limit (the
  // default parsers skip an already-parsed body, so this runs first).
  app.use(json({ limit: BODY_LIMIT }));
  app.use(urlencoded({ extended: false, limit: BODY_LIMIT }));

  const instance = app.getHttpAdapter().getInstance() as {
    set(name: string, value: unknown): void;
  };
  // Number of trusted reverse-proxy hops (0 = direct connection). Drives
  // req.ip for throttling and session IP logging.
  instance.set("trust proxy", config.TRUST_PROXY);

  // Exact-origin allowlist with credentials (S-08). Requests from any other
  // origin get no Access-Control-Allow-Origin header.
  app.enableCors({
    origin: [...config.CORS_ALLOWED_ORIGINS],
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: [
      "Content-Type",
      "X-CSRF-Token",
      "Idempotency-Key",
      "X-Request-Id",
    ],
    exposedHeaders: ["X-Request-Id", "Retry-After", "Content-Disposition"],
    maxAge: 600,
  });

  // Business Spec §8: every business route lives under /api/v1; health
  // probes stay at the root.
  app.setGlobalPrefix("api/v1", { exclude: ["health/live", "health/ready"] });

  // P2-04: validation (422 VALIDATION_ERROR), standard response envelope and
  // the global exception filter that renders the error envelope.
  app.useGlobalPipes(createValidationPipe());
  app.useGlobalFilters(new AllExceptionsFilter());

  // Interceptor order matters: the envelope is outermost so a replayed
  // idempotent result is still wrapped with the CURRENT request id; the
  // idempotency interceptor runs inside it. Modules that are not loaded
  // (unit test apps without the database layer) simply contribute nothing.
  const interceptors: NestInterceptor[] = [
    new ResponseEnvelopeInterceptor(app.get(Reflector)),
  ];
  const idempotency = providerIfPresent(app, IdempotencyInterceptor);
  if (idempotency !== undefined) interceptors.push(idempotency);
  // Audit is innermost: a replayed idempotent request must not audit twice.
  const audit = providerIfPresent(app, AuditInterceptor);
  if (audit !== undefined) interceptors.push(audit);
  app.useGlobalInterceptors(...interceptors);
}

/** Resolves a provider without failing when its module is not loaded. */
function providerIfPresent<T>(
  app: INestApplication,
  token: Type<T>,
): T | undefined {
  try {
    return app.get<T>(token, { strict: false });
  } catch {
    return undefined;
  }
}
