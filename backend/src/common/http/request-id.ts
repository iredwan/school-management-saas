import { randomUUID } from "node:crypto";
import type { NextFunction, Request, Response } from "express";

/** Request-id request/response header (TRD §3.3 #5, P2-02). */
export const REQUEST_ID_HEADER = "x-request-id";

// Client-supplied ids are accepted only after validation (Business Spec §8.2).
const REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{8,128}$/;

export interface RequestWithId extends Request {
  requestId?: string;
}

export function isValidRequestId(value: string): boolean {
  return REQUEST_ID_PATTERN.test(value);
}

/** Reuses a valid incoming id, otherwise generates a fresh UUID. */
export function resolveRequestId(
  incoming: string | string[] | undefined,
): string {
  const value = Array.isArray(incoming) ? incoming[0] : incoming;
  return typeof value === "string" && isValidRequestId(value)
    ? value
    : randomUUID();
}

/**
 * Express middleware: attaches the request id to the request object and sets
 * the `X-Request-Id` response header on every response.
 */
export function requestIdMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const request = req as RequestWithId;
  const id = resolveRequestId(request.headers[REQUEST_ID_HEADER]);
  request.requestId = id;
  res.setHeader("X-Request-Id", id);
  next();
}
