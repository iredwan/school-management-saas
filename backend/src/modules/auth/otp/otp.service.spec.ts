import { describe, expect, it } from "vitest";
import {
  constantTimeEqual,
  generateOtpCode,
  hmacOtpCode,
} from "./otp.service.js";

// P3-04 unit: OTP code shape and HMAC helpers (no database).

describe("P3-04: OTP primitives", () => {
  it("generates 6-digit numeric codes (leading zeros preserved)", () => {
    for (let i = 0; i < 200; i += 1) {
      expect(generateOtpCode()).toMatch(/^\d{6}$/);
    }
  });

  it("computes 32-byte HMACs bound to user and code", () => {
    const key = "test-hmac-key-value";
    const a = hmacOtpCode(key, "user-a", "123456");
    const b = hmacOtpCode(key, "user-a", "123456");
    const otherUser = hmacOtpCode(key, "user-b", "123456");
    const otherCode = hmacOtpCode(key, "user-a", "123457");
    const otherKey = hmacOtpCode("other-key-value", "user-a", "123456");
    expect(a.length).toBe(32);
    expect(a.equals(b)).toBe(true);
    expect(a.equals(otherUser)).toBe(false);
    expect(a.equals(otherCode)).toBe(false);
    expect(a.equals(otherKey)).toBe(false);
  });

  it("compares buffers in constant time shape", () => {
    const a = Buffer.from("abcdefgh");
    expect(constantTimeEqual(a, Buffer.from("abcdefgh"))).toBe(true);
    expect(constantTimeEqual(a, Buffer.from("abcdefgi"))).toBe(false);
    expect(constantTimeEqual(a, Buffer.from("abc"))).toBe(false);
  });
});
