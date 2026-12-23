import { createHmac, timingSafeEqual } from "node:crypto";
import { AppError } from "../errors/app-error.js";

/**
 * Cursor feed tokens (TRD §3.5, P2-05): base64url(JSON {createdAt, id}) plus
 * an HMAC-SHA256 signature under CURSOR_HMAC_SECRET. Any malformed, forged or
 * tampered token is rejected with 400 (AppError VALIDATION_ERROR httpStatus
 * 400) — never leak which part failed.
 */
export interface CursorPayload {
  readonly createdAt: string;
  readonly id: string;
}

const MAX_TOKEN_LENGTH = 2048;

function invalidCursor(): AppError {
  return new AppError("VALIDATION_ERROR", "Invalid cursor.", {
    httpStatus: 400,
  });
}

function signatureFor(payloadEncoded: string, secret: string): string {
  return createHmac("sha256", secret)
    .update(payloadEncoded)
    .digest("base64url");
}

function isValidPayload(value: unknown): value is CursorPayload {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record);
  if (
    keys.length !== 2 ||
    !keys.includes("createdAt") ||
    !keys.includes("id")
  ) {
    return false;
  }
  const { createdAt, id } = record;
  return (
    typeof createdAt === "string" &&
    createdAt.length > 0 &&
    createdAt.length <= 40 &&
    !Number.isNaN(Date.parse(createdAt)) &&
    typeof id === "string" &&
    id.length > 0 &&
    id.length <= 64
  );
}

export function encodeCursor(payload: CursorPayload, secret: string): string {
  if (!isValidPayload(payload)) {
    throw new Error("encodeCursor: invalid cursor payload");
  }
  const canonical = JSON.stringify({
    createdAt: payload.createdAt,
    id: payload.id,
  });
  const encoded = Buffer.from(canonical, "utf8").toString("base64url");
  return `${encoded}.${signatureFor(encoded, secret)}`;
}

export function decodeCursor(token: string, secret: string): CursorPayload {
  if (
    typeof token !== "string" ||
    token.length === 0 ||
    token.length > MAX_TOKEN_LENGTH
  ) {
    throw invalidCursor();
  }
  const parts = token.split(".");
  if (parts.length !== 2) throw invalidCursor();
  const [encoded, signature] = parts;
  if (!encoded || !signature) throw invalidCursor();

  const expected = signatureFor(encoded, secret);
  const providedBuf = Buffer.from(signature, "utf8");
  const expectedBuf = Buffer.from(expected, "utf8");
  if (
    providedBuf.length !== expectedBuf.length ||
    !timingSafeEqual(providedBuf, expectedBuf)
  ) {
    throw invalidCursor();
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
  } catch {
    throw invalidCursor();
  }
  if (!isValidPayload(parsed)) throw invalidCursor();
  return { createdAt: parsed.createdAt, id: parsed.id };
}
