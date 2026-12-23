import { Inject, Injectable } from "@nestjs/common";
import type {
  AuthSession,
  EmailVerificationOtp,
  PasswordResetToken,
  Prisma,
  User,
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

  // --- users / credentials ------------------------------------------------

  findUserByEmail(email: string): Promise<User | null> {
    return this.db.user.findUnique({ where: { email } });
  }

  findUserById(id: string): Promise<User | null> {
    return this.db.user.findUnique({ where: { id } });
  }

  findPasswordCredential(userId: string) {
    return this.db.passwordCredential.findUnique({ where: { userId } });
  }

  updatePasswordCredential(userId: string, passwordHash: string, at: Date) {
    return this.db.passwordCredential.update({
      where: { userId },
      data: { passwordHash, passwordChangedAt: at },
    });
  }

  updateLastLogin(userId: string, at: Date): Promise<User> {
    return this.db.user.update({
      where: { id: userId },
      data: { lastLoginAt: at },
    });
  }

  markEmailVerified(userId: string, at: Date): Promise<User> {
    return this.db.user.update({
      where: { id: userId },
      data: { emailVerifiedAt: at, lastLoginAt: at },
    });
  }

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

  // --- auth_sessions ------------------------------------------------------

  createSession(data: {
    readonly userId: string;
    readonly tokenHash: Buffer;
    readonly csrfSecretHash: Buffer;
    readonly activeSchoolId: string | null;
    readonly ip: string | null;
    readonly userAgent: string | null;
    readonly lastSeenAt: Date;
    readonly idleExpiresAt: Date;
    readonly absoluteExpiresAt: Date;
  }): Promise<AuthSession> {
    return this.db.authSession.create({
      data: {
        userId: data.userId,
        tokenHash: new Uint8Array(data.tokenHash),
        csrfSecretHash: new Uint8Array(data.csrfSecretHash),
        activeSchoolId: data.activeSchoolId,
        ip: data.ip,
        userAgent: data.userAgent,
        lastSeenAt: data.lastSeenAt,
        idleExpiresAt: data.idleExpiresAt,
        absoluteExpiresAt: data.absoluteExpiresAt,
      },
    });
  }

  findSessionByTokenHash(
    tokenHash: Buffer,
  ): Promise<(AuthSession & { user: User }) | null> {
    return this.db.authSession.findUnique({
      where: { tokenHash: new Uint8Array(tokenHash) },
      include: { user: true },
    });
  }

  findSessionById(id: string): Promise<AuthSession | null> {
    return this.db.authSession.findUnique({ where: { id } });
  }

  updateSession(
    id: string,
    data: Prisma.AuthSessionUncheckedUpdateInput,
  ): Promise<AuthSession> {
    return this.db.authSession.update({ where: { id }, data });
  }

  async revokeSessionsWhere(
    where: Prisma.AuthSessionWhereInput,
    reason: string,
    at: Date,
  ): Promise<number> {
    const result = await this.db.authSession.updateMany({
      where: { ...where, revokedAt: null },
      data: { revokedAt: at, revokedReason: reason },
    });
    return result.count;
  }

  listActiveSessions(userId: string, now: Date): Promise<AuthSession[]> {
    return this.db.authSession.findMany({
      where: {
        userId,
        revokedAt: null,
        absoluteExpiresAt: { gt: now },
        idleExpiresAt: { gt: now },
      },
      orderBy: { createdAt: "desc" },
    });
  }

  // --- oauth_accounts / oauth_flow_states ---------------------------------

  createOAuthFlowState(data: {
    readonly stateHash: Buffer;
    readonly nonceHash: Buffer;
    readonly codeVerifierEnc: Buffer;
    readonly nextPath: string | null;
    readonly expiresAt: Date;
  }) {
    return this.db.oauthFlowState.create({
      data: {
        stateHash: new Uint8Array(data.stateHash),
        nonceHash: new Uint8Array(data.nonceHash),
        codeVerifierEnc: new Uint8Array(data.codeVerifierEnc),
        nextPath: data.nextPath,
        expiresAt: data.expiresAt,
      },
    });
  }

  findOAuthFlowStateByHash(stateHash: Buffer) {
    return this.db.oauthFlowState.findUnique({
      where: { stateHash: new Uint8Array(stateHash) },
    });
  }

  async consumeOAuthFlowState(id: string, at: Date): Promise<number> {
    const result = await this.db.oauthFlowState.updateMany({
      where: { id, consumedAt: null },
      data: { consumedAt: at },
    });
    return result.count;
  }

  findOAuthAccount(provider: string, providerUserId: string) {
    return this.db.oauthAccount.findUnique({
      where: {
        provider_providerUserId: { provider, providerUserId },
      },
    });
  }

  createOAuthAccount(data: {
    readonly userId: string;
    readonly provider: string;
    readonly providerUserId: string;
    readonly emailAtLink: string;
  }) {
    return this.db.oauthAccount.create({ data });
  }

  // --- user_totp_credentials / user_recovery_codes ------------------------

  findTotpCredential(userId: string) {
    return this.db.userTotpCredential.findUnique({ where: { userId } });
  }

  upsertTotpCredential(
    userId: string,
    secretEnc: Buffer,
    confirmedAt: Date | null,
  ) {
    return this.db.userTotpCredential.upsert({
      where: { userId },
      create: {
        userId,
        secretEnc: new Uint8Array(secretEnc),
        confirmedAt,
      },
      update: {
        secretEnc: new Uint8Array(secretEnc),
        confirmedAt,
      },
    });
  }

  confirmTotpCredential(userId: string, at: Date) {
    return this.db.userTotpCredential.update({
      where: { userId },
      data: { confirmedAt: at },
    });
  }

  async createRecoveryCodes(
    userId: string,
    codeHashes: readonly Buffer[],
  ): Promise<number> {
    const result = await this.db.userRecoveryCode.createMany({
      data: codeHashes.map((hash) => ({
        userId,
        codeHash: new Uint8Array(hash),
      })),
    });
    return result.count;
  }

  findRecoveryCode(userId: string, codeHash: Buffer) {
    return this.db.userRecoveryCode.findUnique({
      where: {
        userId_codeHash: {
          userId,
          codeHash: new Uint8Array(codeHash),
        },
      },
    });
  }

  async consumeRecoveryCode(id: string, at: Date): Promise<number> {
    const result = await this.db.userRecoveryCode.updateMany({
      where: { id, usedAt: null },
      data: { usedAt: at },
    });
    return result.count;
  }
}
