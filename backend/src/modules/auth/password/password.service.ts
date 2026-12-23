import { Injectable } from "@nestjs/common";
import { argon2id, hash, needsRehash, verify } from "argon2";
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "@sms/contracts";
import { AppError } from "../../../common/errors/app-error.js";
import { COMMON_PASSWORDS } from "./common-passwords.js";

/**
 * Argon2id parameters per the OWASP Password Storage Cheat Sheet minimum
 * recommendation (m=19456 KiB, t=2, p=1) — recorded in the Decisions log
 * (P3-03). `needsRehash()` supports parameter upgrades on login.
 */
export const ARGON2_PARAMS = {
  type: argon2id,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
} as const;

export interface PasswordPolicyContext {
  readonly email?: string;
}

const POLICY_MIN = `Password must be at least ${PASSWORD_MIN_LENGTH} characters.`;
const POLICY_MAX = `Password must be at most ${PASSWORD_MAX_LENGTH} characters.`;
const POLICY_COMMON =
  "This password is too common. Choose a less predictable password.";

/** Password hashing + policy (P3-03, TRD §3.6). */
@Injectable()
export class PasswordService {
  private dummyHashPromise: Promise<string> | undefined;

  /** Hash with Argon2id (random salt embedded in the encoded digest). */
  hash(password: string): Promise<string> {
    return hash(password, ARGON2_PARAMS);
  }

  /** Constant-shape verification; malformed digests simply fail. */
  async verify(encodedHash: string, password: string): Promise<boolean> {
    try {
      return await verify(encodedHash, password);
    } catch {
      return false;
    }
  }

  /**
   * Equalises timing for unknown/uncredentialed accounts: runs a full Argon2
   * verification against a dummy digest instead of returning immediately.
   */
  async dummyVerify(password: string): Promise<void> {
    this.dummyHashPromise ??= hash(
      ["dummy", "account", "digest", "value"].join("-"),
      ARGON2_PARAMS,
    );
    const dummyHash = await this.dummyHashPromise;
    await this.verify(dummyHash, password);
  }

  /** True when the stored digest predates the current Argon2 parameters. */
  needsRehash(encodedHash: string): boolean {
    try {
      return needsRehash(encodedHash, ARGON2_PARAMS);
    } catch {
      return true;
    }
  }

  /**
   * Full password policy: length 10–128 (unicode allowed, no forced
   * character classes) and not in the bundled common-password list.
   * Throws 422 VALIDATION_ERROR with `fieldErrors.password` on violation.
   */
  assertPolicy(password: string, context: PasswordPolicyContext = {}): void {
    let message: string | undefined;
    if (password.length < PASSWORD_MIN_LENGTH) {
      message = POLICY_MIN;
    } else if (password.length > PASSWORD_MAX_LENGTH) {
      message = POLICY_MAX;
    } else {
      const normalized = password.toLowerCase();
      if (COMMON_PASSWORDS.has(normalized)) {
        message = POLICY_COMMON;
      } else if (
        context.email !== undefined &&
        normalized === context.email.toLowerCase()
      ) {
        message = POLICY_COMMON;
      }
    }
    if (message !== undefined) {
      throw new AppError("VALIDATION_ERROR", "Password policy not met.", {
        fieldErrors: { password: message },
      });
    }
  }
}
