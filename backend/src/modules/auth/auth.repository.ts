import { Inject, Injectable } from "@nestjs/common";
import type {
  EmailVerificationOtp,
  PasswordResetToken,
} from "../../generated/prisma/client.js";
import { PrismaService } from "../../database/prisma.service.js";

/**
 * Repository for the global auth tables (no RLS — 05_Schema §2.3: reachable
 * only through AuthModule repositories). The typed Prisma client is used
 * directly here; tenant-owned tables (schools, settings, memberships) are
 * written through `PrismaService.tenantTransaction()` in AuthService instead.
 */
@Injectable()
export class AuthRepository {
  constructor(@Inject(PrismaService) private readonly db: PrismaService) {}

  // --- email_verification_otps --------------------------------------------

  findActiveOtp(userId: string): Promise<EmailVerificationOtp | null> {
    return this.db.emailVerificationOtp.findFirst({
      where: { userId, consumedAt: null, invalidatedAt: null },
      orderBy: { createdAt: "desc" },
    });
  }

  findLatestOtp(userId: string): Promise<EmailVerificationOtp | null> {
    return this.db.emailVerificationOtp.findFirst({
      where: { userId },
      orderBy: { sentAt: "desc" },
    });
  }

  async invalidateActiveOtps(userId: string, at: Date): Promise<number> {
    const result = await this.db.emailVerificationOtp.updateMany({
      where: { userId, consumedAt: null, invalidatedAt: null },
      data: { invalidatedAt: at },
    });
    return result.count;
  }

  createOtp(data: {
    readonly userId: string;
    readonly codeHmac: Buffer;
    readonly expiresAt: Date;
    readonly maxAttempts: number;
    readonly sentAt: Date;
  }): Promise<EmailVerificationOtp> {
    return this.db.emailVerificationOtp.create({
      data: {
        userId: data.userId,
        codeHmac: new Uint8Array(data.codeHmac),
        expiresAt: data.expiresAt,
        maxAttempts: data.maxAttempts,
        sentAt: data.sentAt,
      },
    });
  }

  /** Atomic attempt increment (single UPDATE … RETURNING). */
  incrementOtpAttempts(id: string): Promise<EmailVerificationOtp> {
    return this.db.emailVerificationOtp.update({
      where: { id },
      data: { attempts: { increment: 1 } },
    });
  }

  async consumeOtp(id: string, at: Date): Promise<number> {
    const result = await this.db.emailVerificationOtp.updateMany({
      where: { id, consumedAt: null, invalidatedAt: null },
      data: { consumedAt: at },
    });
    return result.count;
  }

  async invalidateOtp(id: string, at: Date): Promise<void> {
    await this.db.emailVerificationOtp.updateMany({
      where: { id, consumedAt: null, invalidatedAt: null },
      data: { invalidatedAt: at },
    });
  }

  // --- password_reset_tokens ----------------------------------------------

  findResetTokenByHash(tokenHash: Buffer): Promise<PasswordResetToken | null> {
    return this.db.passwordResetToken.findUnique({
      where: { tokenHash: new Uint8Array(tokenHash) },
    });
  }

  async invalidateUnusedResetTokens(userId: string, at: Date): Promise<number> {
    const result = await this.db.passwordResetToken.updateMany({
      where: { userId, usedAt: null },
      data: { usedAt: at },
    });
    return result.count;
  }

  createResetToken(data: {
    readonly userId: string;
    readonly tokenHash: Buffer;
    readonly expiresAt: Date;
    readonly requestedIp?: string | null;
  }): Promise<PasswordResetToken> {
    return this.db.passwordResetToken.create({
      data: {
        userId: data.userId,
        tokenHash: new Uint8Array(data.tokenHash),
        expiresAt: data.expiresAt,
        requestedIp: data.requestedIp ?? null,
      },
    });
  }

  async markResetTokenUsed(id: string, at: Date): Promise<number> {
    const result = await this.db.passwordResetToken.updateMany({
      where: { id, usedAt: null },
      data: { usedAt: at },
    });
    return result.count;
  }
}
