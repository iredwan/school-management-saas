import { describe, expect, it } from "vitest";
import { uuidv7 } from "./uuid.js";

describe("uuidv7", () => {
  it("emits RFC 9562 v7 UUIDs", () => {
    const value = uuidv7();
    expect(value).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });

  it("encodes the millisecond timestamp in the first 48 bits (time ordered)", () => {
    const earlierMs = 1_700_000_000_000;
    const laterMs = 1_700_000_001_000;
    const earlier = uuidv7(earlierMs);
    const later = uuidv7(laterMs);
    expect(earlier.replace(/-/g, "").slice(0, 12)).toBe(
      BigInt(earlierMs).toString(16).padStart(12, "0"),
    );
    expect(later.replace(/-/g, "").slice(0, 12)).toBe(
      BigInt(laterMs).toString(16).padStart(12, "0"),
    );
    expect(earlier < later).toBe(true);
  });

  it("is unique across calls", () => {
    const values = new Set(Array.from({ length: 100 }, () => uuidv7()));
    expect(values.size).toBe(100);
  });
});
