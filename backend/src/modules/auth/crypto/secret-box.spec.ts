import { describe, expect, it } from "vitest";
import { decryptSecret, encryptSecret } from "./secret-box.js";

describe("AES-256-GCM secret box", () => {
  it("round-trips and never stores plaintext", () => {
    const value = ["pkce", "verifier", "value"].join("-");
    const box = encryptSecret(value, "key-one");
    expect(box.length).toBeGreaterThan(28);
    expect(box.toString("utf8")).not.toContain(value);
    expect(decryptSecret(box, "key-one")).toBe(value);
  });

  it("uses a fresh IV per encryption", () => {
    const a = encryptSecret("same-value", "key-one");
    const b = encryptSecret("same-value", "key-one");
    expect(a.equals(b)).toBe(false);
    expect(decryptSecret(a, "key-one")).toBe("same-value");
    expect(decryptSecret(b, "key-one")).toBe("same-value");
  });

  it("rejects a wrong key or tampered ciphertext", () => {
    const box = encryptSecret("secret-value", "key-one");
    expect(() => decryptSecret(box, "key-two")).toThrow();
    const tampered = Buffer.from(box);
    tampered[tampered.length - 1] = (tampered[tampered.length - 1] ?? 0) ^ 0xff;
    expect(() => decryptSecret(tampered, "key-one")).toThrow();
    expect(() => decryptSecret(Buffer.from("short"), "key-one")).toThrow();
  });
});
