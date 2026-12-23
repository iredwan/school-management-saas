import { describe, expect, it } from "vitest";
import { generate } from "otplib";
import { testConfig } from "../../../config/test-config.js";
import { TotpService } from "./totp.service.js";

describe("P3-14: TotpService", () => {
  const service = new TotpService(testConfig());

  it("generates an otpauth URI whose secret verifies real TOTP codes", async () => {
    const enrollment = service.generateEnrollment("admin@example.test");
    expect(enrollment.otpAuthUri).toMatch(/^otpauth:\/\/totp\//);
    expect(enrollment.otpAuthUri).toContain("admin%40example.test");
    expect(enrollment.otpAuthUri).toContain("issuer=School%20Management");

    const url = new URL(enrollment.otpAuthUri);
    const secretParam = url.searchParams.get("secret") ?? "";
    expect(secretParam).toBeDefined();
    const code = await generate({ secret: secretParam });
    expect(await service.verifyCode(enrollment.secretValue, code)).toBe(true);
    const wrong = code === "000000" ? "111111" : "000000";
    expect(await service.verifyCode(enrollment.secretValue, wrong)).toBe(false);
    expect(await service.verifyCode(enrollment.secretValue, "not-a-code")).toBe(
      false,
    );
  });

  it("encrypts the secret at rest (round-trip, never plaintext)", () => {
    const enrollment = service.generateEnrollment("admin@example.test");
    const box = service.encryptSecretValue(enrollment.secretValue);
    expect(box.toString("utf8")).not.toContain(enrollment.secretValue);
    expect(service.decryptSecretValue(box)).toBe(enrollment.secretValue);
  });

  it("generates unique single-use recovery codes and hashes them", () => {
    const codes = service.generateRecoveryCodes(10);
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    for (const code of codes) {
      expect(code).toMatch(/^[0-9A-F]{5}-[0-9A-F]{5}$/);
      const hash = service.hashRecoveryCode(code);
      expect(hash.length).toBe(32);
      expect(hash.equals(service.hashRecoveryCode(code.toLowerCase()))).toBe(
        true,
      );
    }
  });
});
