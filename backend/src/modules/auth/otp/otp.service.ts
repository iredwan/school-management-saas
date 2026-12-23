import { Inject, Injectable } from "@nestjs/common";
import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { APP_CONFIG, type AppConfig } from "../../../config/env.schema.js";
import { AppError } from "../../../common/errors/app-error.js";
import { AuthRepository } from "../auth.repository.js";

export const OTP_CODE_DIGITS = 6;

/** 6-digit numeric code from a CSPRNG (leading zeros preserved). */
export function generateOtpCode(): string {
  return randomInt(0, 1_000_000).toString().padStart(OTP_CODE_DIGITS, "0");
}

/** HMAC-SHA256(OTP_HMAC_SECRET, `${userId}:${code}`) — never plaintext. */
export function hmacOtpCode(
  hmacKey: string,
  userId: string,
  code: string,
): Buffer {
  return createHmac("sha256", hmacKey).update(`${userId}:${code}`).digest();
}

export function constantTimeEqual(
  expected: Buffer,
  candidate: Buffer,
): boolean {
  if (expected.length !== candidate.length) return false;
  return timingSafeEqual(expected, candidate);
}

export interface PreparedOtp {
  readonly code: string;
  readonly codeHmac: Buffer;
  readonly expiresAt: Date;
  readonly maxAttempts: number;
  readonly sentAt: Date;
}

export interface IssuedOtp {
  /** Plaintext code — only kept in memory to render the email. */
  readonly code: string;
  readonly expiresAt: Date;
  readonly sentAt: Date;
}

/**
 * Email-verification OTP service (P3-04, TRD §3.6 / 05_Schema §3.1 / §4.2):
 * 6-digit CSPRNG code, HMAC-stored, 10 min TTL, 5 attempts, 60 s resend
 * cooldown, one active OTP per user (partial unique index), single-use,
 * constant-time comparison, atomic attempt increments.
 */
@Injectable()
export class OtpService {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(AuthRepository) private readonly repo: AuthRepository,
  ) {}

  private hmac(userId: string, code: string): Buffer {
    return hmacOtpCode(this.config.OTP_HMAC_SECRET, userId, code);
  }

  /** Seconds left before another OTP may be sent to this user (0 = allowed). */
  async remainingCooldownSeconds(userId: string): Promise<number> {
    const latest = await this.repo.findLatestOtp(userId);
    if (latest === null) return 0;
    const elapsedMs = Date.now() - latest.sentAt.getTime();
    const cooldownMs = this.config.OTP_RESEND_COOLDOWN_SECONDS * 1000;
    return elapsedMs >= cooldownMs
      ? 0
      : Math.ceil((cooldownMs - elapsedMs) / 1000);
  }

  /**
   * Invalidates any previous active OTP and issues a fresh one. Callers send
   * the returned plaintext code by email and must never log or persist it.
   */
  async issue(userId: string): Promise<IssuedOtp> {
    const prepared = this.prepare(userId);
    await this.repo.invalidateActiveOtps(userId, prepared.sentAt);
    await this.repo.createOtp({
      userId,
      codeHmac: prepared.codeHmac,
      expiresAt: prepared.expiresAt,
      maxAttempts: prepared.maxAttempts,
      sentAt: prepared.sentAt,
    });
    return {
      code: prepared.code,
      expiresAt: prepared.expiresAt,
      sentAt: prepared.sentAt,
    };
  }

  /**
   * Pure preparation (no database write) for callers that must insert the
   * OTP row inside their own transaction (e.g. the sign-up transaction).
   */
  prepare(userId: string): PreparedOtp {
    const sentAt = new Date();
    const code = generateOtpCode();
    const expiresAt = new Date(
      sentAt.getTime() + this.config.OTP_TTL_MINUTES * 60_000,
    );
    return {
      code,
      codeHmac: this.hmac(userId, code),
      expiresAt,
      maxAttempts: this.config.OTP_MAX_ATTEMPTS,
      sentAt,
    };
  }

  /**
   * Verifies a code against the user's active OTP:
   *  - no active OTP / expired        → 422 OTP_EXPIRED
   *  - attempts exhausted             → 422 OTP_INVALID "Too many attempts…"
   *  - wrong code                     → 422 OTP_INVALID "Incorrect code. N attempts left."
   *  - correct code                   → consumed (single-use) and returns
   */
  async verify(userId: string, code: string): Promise<void> {
    const now = new Date();
    const active = await this.repo.findActiveOtp(userId);
    if (active === null) {
      throw new AppError(
        "OTP_EXPIRED",
        "Verification code has expired. Request a new code.",
      );
    }
    if (active.expiresAt.getTime() <= now.getTime()) {
      await this.repo.invalidateOtp(active.id, now);
      throw new AppError(
        "OTP_EXPIRED",
        "Verification code has expired. Request a new code.",
      );
    }

    // Atomic increment: concurrent guesses can never bypass the limit.
    const updated = await this.repo.incrementOtpAttempts(active.id);
    if (updated.attempts > updated.maxAttempts) {
      throw new AppError(
        "OTP_INVALID",
        "Too many attempts. Request a new code.",
      );
    }

    const expected = this.hmac(userId, code);
    const stored = Buffer.from(updated.codeHmac);
    if (!constantTimeEqual(expected, stored)) {
      const remaining = Math.max(0, updated.maxAttempts - updated.attempts);
      throw new AppError(
        "OTP_INVALID",
        `Incorrect code. ${remaining} attempts left.`,
      );
    }

    const consumed = await this.repo.consumeOtp(updated.id, now);
    if (consumed !== 1) {
      throw new AppError(
        "OTP_EXPIRED",
        "Verification code has expired. Request a new code.",
      );
    }
  }
}
