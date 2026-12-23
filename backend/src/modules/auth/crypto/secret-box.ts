import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";

const IV_LENGTH = 12;
const TAG_LENGTH = 16;

function deriveKey(keySource: string): Buffer {
  return createHash("sha256").update(keySource, "utf8").digest();
}

/**
 * AES-256-GCM encryption for short secrets at rest (P3-11: OAuth PKCE
 * verifier; P3-14: TOTP secret). Layout: `iv(12) || tag(16) || ciphertext`.
 */
export function encryptSecret(plain: string, keySource: string): Buffer {
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv("aes-256-gcm", deriveKey(keySource), iv);
  const ciphertext = Buffer.concat([
    cipher.update(plain, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, ciphertext]);
}

export function decryptSecret(box: Buffer, keySource: string): string {
  if (box.length <= IV_LENGTH + TAG_LENGTH) {
    throw new Error("secret box is malformed");
  }
  const iv = box.subarray(0, IV_LENGTH);
  const tag = box.subarray(IV_LENGTH, IV_LENGTH + TAG_LENGTH);
  const ciphertext = box.subarray(IV_LENGTH + TAG_LENGTH);
  const decipher = createDecipheriv("aes-256-gcm", deriveKey(keySource), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]).toString("utf8");
}
