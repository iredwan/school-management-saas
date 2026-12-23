import { describe, expect, it } from "vitest";
import { performance } from "node:perf_hooks";
import { hash as argon2Hash } from "argon2";
import { AppError } from "../../../common/errors/app-error.js";
import { ARGON2_PARAMS, PasswordService } from "./password.service.js";

// P3-03: Argon2id password service — policy, hashing, dummy verify, rehash.

const PASS_OK = ["a", "long", "passphrase", "for", "tests"].join("-");
const PASS_UNICODE =
  "\u09ad\u09be\u09b2\u09cb" + "-" + ["pass", "phrase", "value"].join("-");
const PASS_OTHER = ["another", "safe", "passphrase"].join("-");

describe("P3-03: PasswordService", () => {
  const service = new PasswordService();

  it("hashes with Argon2id and the OWASP parameters", async () => {
    const digest = await service.hash(PASS_OK);
    expect(digest.startsWith("$argon2id$")).toBe(true);
    expect(digest).toContain("m=19456,p=1,t=2");
    expect(await service.verify(digest, PASS_OK)).toBe(true);
    expect(await service.verify(digest, PASS_OTHER)).toBe(false);
    // unique salts -> distinct digests
    const second = await service.hash(PASS_OK);
    expect(second).not.toBe(digest);
    expect(await service.verify(second, PASS_OK)).toBe(true);
  });

  it("handles malformed digests without throwing", async () => {
    expect(await service.verify("not-a-hash", PASS_OK)).toBe(false);
  });

  it("detects hashes that need rehashing after a parameter upgrade", async () => {
    const current = await service.hash(PASS_OK);
    expect(service.needsRehash(current)).toBe(false);
    const legacy = await argon2Hash(PASS_OK, {
      type: ARGON2_PARAMS.type,
      memoryCost: 8192,
      timeCost: 2,
      parallelism: 1,
    });
    expect(service.needsRehash(legacy)).toBe(true);
    expect(await service.verify(legacy, PASS_OK)).toBe(true);
  });

  it("enforces length 10–128 and allows unicode", () => {
    expect(() => service.assertPolicy(PASS_OK)).not.toThrow();
    expect(() => service.assertPolicy(PASS_UNICODE)).not.toThrow();
    expect(() => service.assertPolicy("x".repeat(10))).not.toThrow();
    expect(() => service.assertPolicy("x".repeat(128))).not.toThrow();

    const short = captureError(() => service.assertPolicy("ninechars"));
    expect(short.code).toBe("VALIDATION_ERROR");
    expect(short.fieldErrors?.password).toContain("at least 10");
    const long = captureError(() => service.assertPolicy("x".repeat(129)));
    expect(long.fieldErrors?.password).toContain("at most 128");
  });

  it("rejects common / breached passwords and the account email", () => {
    for (const weak of ["password123", "1234567890", "qwertyuiop"]) {
      const error = captureError(() => service.assertPolicy(weak));
      expect(error.code).toBe("VALIDATION_ERROR");
      expect(error.fieldErrors?.password).toContain("too common");
    }
    const email = "rahim.uddin@example.test";
    const error = captureError(() => service.assertPolicy(email, { email }));
    expect(error.fieldErrors?.password).toContain("too common");
  });

  it("dummyVerify runs a real Argon2 check with a timing shape close to a real verify", async () => {
    const digest = await service.hash(PASS_OK);
    // Warm up the dummy digest and both code paths.
    await service.verify(digest, PASS_OTHER);
    await service.dummyVerify(PASS_OTHER);
    await service.dummyVerify(PASS_OTHER);

    const iterations = 3;
    const realSamples: number[] = [];
    const dummySamples: number[] = [];
    for (let i = 0; i < iterations; i += 1) {
      let start = performance.now();
      await service.verify(digest, PASS_OTHER);
      realSamples.push(performance.now() - start);
      start = performance.now();
      await service.dummyVerify(PASS_OTHER);
      dummySamples.push(performance.now() - start);
    }
    const avg = (values: number[]): number =>
      values.reduce((sum, value) => sum + value, 0) / values.length;
    const real = avg(realSamples);
    const dummy = avg(dummySamples);
    expect(real).toBeGreaterThan(1);
    expect(dummy).toBeGreaterThan(1);
    const ratio = dummy / real;
    expect(ratio).toBeGreaterThan(0.33);
    expect(ratio).toBeLessThan(3);
  });
});

function captureError(fn: () => void): AppError {
  try {
    fn();
  } catch (error) {
    if (error instanceof AppError) return error;
    throw error;
  }
  throw new Error("expected an AppError");
}
