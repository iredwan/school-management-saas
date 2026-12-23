import { createHash } from "node:crypto";

/** Idempotency-Key header validation (client-generated opaque key). */
export const IDEMPOTENCY_KEY_HEADER = "idempotency-key";
const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9._:-]{8,128}$/;

export function isValidIdempotencyKey(value: unknown): value is string {
  return typeof value === "string" && IDEMPOTENCY_KEY_PATTERN.test(value);
}

export interface IdempotentRequestShape {
  readonly method: string;
  readonly route: string;
  readonly params?: Record<string, unknown>;
  readonly query?: Record<string, unknown>;
  readonly body?: unknown;
}

function canonicalise(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalise);
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      const v = record[key];
      if (v !== undefined) out[key] = canonicalise(v);
    }
    return out;
  }
  return value;
}

/**
 * Deterministic hash of what identifies a request payload for idempotency:
 * method, route, path/query params and body with object keys sorted. Key
 * order in JSON bodies must not change the hash.
 */
export function hashIdempotentRequest(request: IdempotentRequestShape): Buffer {
  const canonical = JSON.stringify({
    method: request.method.toUpperCase(),
    route: request.route,
    params: canonicalise(request.params ?? {}),
    query: canonicalise(request.query ?? {}),
    body: canonicalise(request.body ?? null),
  });
  return createHash("sha256").update(canonical, "utf8").digest();
}
