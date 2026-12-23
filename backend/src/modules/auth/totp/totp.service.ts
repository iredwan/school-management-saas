import { Inject, Injectable } from "@nestjs/common";
import { createHash, randomBytes } from "node:crypto";
import { generateSecret, generateURI, verify } from "otplib";
import { APP_CONFIG, type AppConfig } from "../../../config/env.schema.js";
import { decryptSecret, encryptSecret } from "../crypto/secret-box.js";

export const TOTP_ISSUER = "School Management";
export const RECOVERY_CODE_COUNT = 10;

/**
 * TOTP second factor for Platform Super Admin (P3-14, D-4): RFC 6238 via
 * otplib, secret encrypted at rest with the SESSION_SECRET-derived key,
 * single-use hashed recovery codes.
 */
@Injectable()
export class TotpService {
  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  encryptSecretValue(secretValue: string): Buffer {
    return encryptSecret(secretValue, this.config.SESSION_SECRET);
  }

  decryptSecretValue(secretEnc: Uint8Array): string {
    return decryptSecret(Buffer.from(secretEnc), this.config.SESSION_SECRET);
  }

  generateEnrollment(label: string): {
    readonly secretValue: string;
    readonly otpAuthUri: string;
  } {
    const secretValue = generateSecret();
    const otpAuthUri = generateURI({
      issuer: TOTP_ISSUER,
      label,
      secret: secretValue,
    });
    return { secretValue, otpAuthUri };
  }

  async verifyCode(secretValue: string, code: string): Promise<boolean> {
    try {
      const result = await verify({ secret: secretValue, token: code });
      return result.valid;
    } catch {
      return false;
    }
  }

  generateRecoveryCodes(count: number = RECOVERY_CODE_COUNT): string[] {
    const codes = new Set<string>();
    while (codes.size < count) {
      const raw = randomBytes(5).toString("hex").toUpperCase();
      codes.add(`${raw.slice(0, 5)}-${raw.slice(5)}`);
    }
    return [...codes];
  }

  hashRecoveryCode(code: string): Buffer {
    return createHash("sha256")
      .update(code.trim().toUpperCase(), "utf8")
      .digest();
  }
}
