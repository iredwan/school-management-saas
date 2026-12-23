import { describe, expect, it } from "vitest";
import {
  hashIdempotentRequest,
  isValidIdempotencyKey,
} from "./request-hash.js";

describe("P2-08: idempotent request hash", () => {
  it("is stable across JSON key order and nested object key order", () => {
    const a = hashIdempotentRequest({
      method: "post",
      route: "/api/v1/payments",
      body: { amount: "100.00", meta: { b: 1, a: 2 }, items: [1, 2] },
    });
    const b = hashIdempotentRequest({
      method: "POST",
      route: "/api/v1/payments",
      body: { items: [1, 2], meta: { a: 2, b: 1 }, amount: "100.00" },
    });
    expect(a.equals(b)).toBe(true);
    expect(a.length).toBe(32);
  });

  it("changes when the payload, params, query or route changes", () => {
    const base = {
      method: "POST",
      route: "/api/v1/payments",
      body: { amount: "100.00" },
    };
    const differentBody = hashIdempotentRequest({
      ...base,
      body: { amount: "100.01" },
    });
    const differentQuery = hashIdempotentRequest({
      ...base,
      query: { x: "1" },
    });
    const differentParams = hashIdempotentRequest({
      ...base,
      params: { id: "1" },
    });
    const differentRoute = hashIdempotentRequest({ ...base, route: "/other" });
    const hashes = [
      hashIdempotentRequest(base),
      differentBody,
      differentQuery,
      differentParams,
      differentRoute,
    ];
    expect(new Set(hashes.map((h) => h.toString("hex"))).size).toBe(5);
  });

  it("treats array order as significant", () => {
    const a = hashIdempotentRequest({
      method: "POST",
      route: "/r",
      body: { ids: ["a", "b"] },
    });
    const b = hashIdempotentRequest({
      method: "POST",
      route: "/r",
      body: { ids: ["b", "a"] },
    });
    expect(a.equals(b)).toBe(false);
  });

  it("validates idempotency keys (8-128 chars of [A-Za-z0-9._:-])", () => {
    expect(isValidIdempotencyKey("123e4567-e89b-12d3-a456-426614174000")).toBe(
      true,
    );
    expect(isValidIdempotencyKey("key_1234")).toBe(true);
    expect(isValidIdempotencyKey("short")).toBe(false);
    expect(isValidIdempotencyKey("has space in it")).toBe(false);
    expect(isValidIdempotencyKey("x".repeat(129))).toBe(false);
    expect(isValidIdempotencyKey(undefined)).toBe(false);
    expect(isValidIdempotencyKey(12345678)).toBe(false);
  });
});
