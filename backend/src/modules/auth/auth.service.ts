import { Inject, Injectable, Logger } from "@nestjs/common";
import { createHash, randomBytes } from "node:crypto";
import {
  permissionsForRole,
  type AuthMe,
  type AuthStatus,
  type ForgotPasswordInput,
  type LoginInput,
  type MembershipRole,
  type ResetPasswordInput,
  type ChangePasswordInput,
  type RegisterInput,
  type ResendVerificationInput,
  type RevokeOthersResult,
  type SessionInfo,
  type VerifyEmailInput,
} from "@sms/contracts";
import { APP_CONFIG, type AppConfig } from "../../config/env.schema.js";
import { AuditService } from "../../common/audit/audit.service.js";
import { AppError } from "../../common/errors/app-error.js";
import { PrismaService } from "../../database/prisma.service.js";
import { uuidv7 } from "../../common/util/uuid.js";
import { decryptSecret, encryptSecret } from "./crypto/secret-box.js";
import {
  GOOGLE_OIDC,
  type GoogleClaims,
  type GoogleOidcClient,
} from "./google/google-oidc.client.js";
import { MailService } from "../mail/mail.service.js";
import { createDefaultGradingScale } from "../exams/default-grading-scale.js";
import type { MailLocale } from "../mail/mail.templates.js";
import type { Role } from "@sms/contracts";
import { SUPPORT_MODE_PERMISSIONS } from "@sms/contracts/permissions";
import { Prisma, type User } from "../../generated/prisma/client.js";
import { AuthRepository } from "./auth.repository.js";
import { OtpService } from "./otp/otp.service.js";
import { PasswordService } from "./password/password.service.js";
import { SessionService } from "./session/session.service.js";
import { TotpService } from "./totp/totp.service.js";

export interface ClientMeta {
  readonly ip: string | null;
  readonly userAgent: string | null;
}

export function toMailLocale(locale: string): MailLocale {
  return locale === "en" ? "en" : "bn";
}

/** Unique school slug matching the DB CHECK `^[a-z0-9-]{3,63}$`. */
export function schoolSlugFor(name: string): string {
  const base = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const prefix = base.length >= 3 ? base : "school";
  return `${prefix.slice(0, 54)}-${randomBytes(4).toString("hex")}`;
}

export interface VerifyEmailResult {
  readonly me: AuthMe;
  readonly sid: string;
  readonly maxAgeMs: number;
}

export interface LoginResult extends VerifyEmailResult {
  readonly rememberMe: boolean;
}

const REMEMBER_ME_ROLES = new Set(["school_admin", "accountant"]);

/**
 * Auth orchestration service (P3): sign-up, verification, login, reset,
 * sessions. Business rules live here; global-table persistence in
 * AuthRepository and tenant-owned rows in `tenantTransaction`.
 */
@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(AuthRepository) private readonly repo: AuthRepository,
    @Inject(PrismaService) private readonly db: PrismaService,
    @Inject(PasswordService) private readonly passwords: PasswordService,
    @Inject(OtpService) private readonly otp: OtpService,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(MailService) private readonly mail: MailService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(GOOGLE_OIDC) private readonly google: GoogleOidcClient,
    @Inject(TotpService) private readonly totp: TotpService,
  ) {}

  protected async recordAudit(input: {
    readonly action: string;
    readonly schoolId?: string | null;
    readonly actorUserId?: string | null;
    readonly actorRole?: string | null;
    readonly targetType?: string;
    readonly targetId?: string;
    readonly summary?: Readonly<Record<string, unknown>>;
  }): Promise<void> {
    try {
      await this.audit.record(input);
    } catch (error) {
      const reason = error instanceof Error ? error.name : "unknown";
      this.logger.warn(`audit record failed (${input.action}: ${reason})`);
    }
  }

  private async notifyExistingAccount(
    email: string,
    locale: MailLocale,
  ): Promise<void> {
    const resetUrl = `${this.config.FRONTEND_URL}/forgot-password`;
    await this.mail.sendExistingAccountNotice(email, locale, { resetUrl });
  }

  /**
   * `POST /auth/register` (P3-07, 05_Schema §6 sign-up transaction):
   * one transaction creates user + password credential + pending school +
   * settings + school_admin membership + verification OTP; the email is sent
   * only after the commit. An already-registered email gets the exact same
   * generic response (and an explanatory email with a reset link instead of
   * an OTP). Returns 201 `{status: "verification_sent"}` either way.
   *
   * P11-01 resolves the P3-07 deferral: the same transaction creates the
   * school's default grading scale + bands and points
   * `school_settings.default_grading_scale_id` at it.
   */
  async register(input: RegisterInput, meta: ClientMeta): Promise<AuthStatus> {
    void meta;
    this.passwords.assertPolicy(input.password, { email: input.email });

    const existing = await this.repo.findUserByEmail(input.email);
    if (existing !== null) {
      // Same Argon2 cost as the new-account path (timing parity, S-07).
      await this.passwords.hash(input.password);
      await this.notifyExistingAccount(
        existing.email,
        toMailLocale(existing.locale),
      );
      return { status: "verification_sent" };
    }

    const passwordHash = await this.passwords.hash(input.password);
    const userId = uuidv7();
    const schoolId = uuidv7();
    const preparedOtp = this.otp.prepare(userId);

    try {
      await this.db.tenantTransaction({ userId, schoolId }, async (tx) => {
        await tx.user.create({
          data: { id: userId, email: input.email, name: input.name },
        });
        await tx.passwordCredential.create({
          data: { userId, passwordHash },
        });
        await tx.school.create({
          data: {
            id: schoolId,
            name: input.schoolName,
            slug: schoolSlugFor(input.schoolName),
            status: "pending",
            createdById: userId,
          },
        });
        const gradingScaleId = await createDefaultGradingScale(tx, schoolId);
        await tx.schoolSetting.create({
          data: { schoolId, defaultGradingScaleId: gradingScaleId },
        });
        await tx.schoolMembership.create({
          data: { schoolId, userId, role: "school_admin", status: "active" },
        });
        await tx.emailVerificationOtp.create({
          data: {
            userId,
            codeHmac: new Uint8Array(preparedOtp.codeHmac),
            expiresAt: preparedOtp.expiresAt,
            maxAttempts: preparedOtp.maxAttempts,
            sentAt: preparedOtp.sentAt,
          },
        });
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        // Concurrent registration for the same email: generic response.
        await this.notifyExistingAccount(input.email, "bn");
        return { status: "verification_sent" };
      }
      throw error;
    }

    // Only after the commit: verification email + audit (best effort).
    await this.mail.sendVerificationOtp(input.email, "bn", {
      name: input.name,
      code: preparedOtp.code,
    });
    await this.recordAudit({
      action: "auth.register",
      schoolId,
      actorUserId: userId,
      actorRole: "school_admin",
    });
    return { status: "verification_sent" };
  }

  /**
   * Builds the `AuthMe` payload (P3-08/P3-09): user, active memberships with
   * their school names (tenant-scoped read so RLS applies), the active school
   * and the permissions of its membership role.
   *
   * In Super Admin support mode (P14-01) the payload reports the support
   * context (banner + the read-only bundle) and the school viewed becomes the
   * active school of the payload.
   */
  async buildAuthMe(
    userId: string,
    activeSchoolId: string | null,
    supportSchoolId: string | null = null,
  ): Promise<AuthMe> {
    const user = await this.repo.findUserById(userId);
    if (user === null) throw new AppError("UNAUTHENTICATED");
    const memberships = await this.db.tenantTransaction({ userId }, (tx) =>
      tx.schoolMembership.findMany({
        where: { userId, status: "active" },
        include: { school: true },
        orderBy: { createdAt: "asc" },
      }),
    );
    const supportSchool =
      supportSchoolId === null || user.platformRole !== "super_admin"
        ? null
        : await this.db
            .forTenant({ platformMode: true, userId })
            .school.findUnique({
              where: { id: supportSchoolId },
              select: { id: true, name: true },
            });
    const support =
      supportSchool === null
        ? null
        : { schoolId: supportSchool.id, schoolName: supportSchool.name };
    const activeMembership =
      activeSchoolId === null
        ? null
        : (memberships.find((m) => m.schoolId === activeSchoolId) ?? null);
    return {
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        locale: user.locale === "en" ? "en" : "bn",
        emailVerified: user.emailVerifiedAt !== null,
        platformRole: user.platformRole,
      },
      memberships: memberships.map((m) => ({
        schoolId: m.schoolId,
        schoolName: m.school?.name ?? "",
        role: m.role as MembershipRole,
        status: "active" as const,
      })),
      activeSchoolId: support === null ? activeSchoolId : support.schoolId,
      permissions:
        support !== null
          ? [...SUPPORT_MODE_PERMISSIONS]
          : activeMembership === null
            ? []
            : permissionsForRole(activeMembership.role as Role),
      support,
    };
  }

  /**
   * `POST /auth/active-school` (P5-02, US-006): switches the session's active
   * school after verifying an ACTIVE membership and an active school. A
   * foreign/unknown school id returns 404 (no existence hint, S-03).
   */
  async setActiveSchool(
    userId: string,
    sessionId: string,
    schoolId: string,
  ): Promise<AuthMe> {
    const found = await this.db.tenantTransaction(
      { userId, schoolId },
      async (tx) => {
        const membership = await tx.schoolMembership.findUnique({
          where: { schoolId_userId: { schoolId, userId } },
        });
        const school = await tx.school.findUnique({ where: { id: schoolId } });
        return { membership, school };
      },
    );
    if (found.membership === null || found.school === null) {
      throw new AppError("NOT_FOUND");
    }
    if (
      found.school.status === "suspended" ||
      found.school.status === "archived"
    ) {
      await this.sessions.revokeAllForUser(userId, "school_suspended");
      throw new AppError(
        "FORBIDDEN",
        "This school is suspended. Contact your platform administrator.",
      );
    }
    if (found.membership.status !== "active") {
      throw new AppError(
        "FORBIDDEN",
        "Your access to this school is not active. Contact your school admin.",
      );
    }
    await this.sessions.setActiveSchool(sessionId, schoolId);
    await this.recordAudit({
      action: "auth.active_school_changed",
      schoolId,
      actorUserId: userId,
      actorRole: found.membership.role,
      targetType: "school",
      targetId: schoolId,
    });
    return this.buildAuthMe(userId, schoolId);
  }

  /** Picks the only active membership's school, otherwise null. */
  private async chooseActiveSchool(userId: string): Promise<string | null> {
    const memberships = await this.db.tenantTransaction({ userId }, (tx) =>
      tx.schoolMembership.findMany({
        where: { userId, status: "active" },
        select: { schoolId: true },
      }),
    );
    return memberships.length === 1 ? (memberships[0]?.schoolId ?? null) : null;
  }

  /**
   * `POST /auth/verify-email` (P3-08): verifies the email OTP (expiry, attempt
   * limit, single-use — OtpService), marks the email verified, auto-creates a
   * session (rotating any existing cookie session) and returns `AuthMe`.
   */
  async verifyEmail(
    input: VerifyEmailInput,
    meta: ClientMeta & { readonly csrfToken: string },
  ): Promise<VerifyEmailResult> {
    const user = await this.repo.findUserByEmail(input.email);
    if (user === null || user.emailVerifiedAt !== null) {
      // Unknown email and already-verified accounts answer identically so the
      // endpoint cannot be used to enumerate accounts.
      throw new AppError("OTP_INVALID", "Incorrect code.");
    }
    await this.otp.verify(user.id, input.code);
    const verifiedUser = await this.repo.markEmailVerified(user.id, new Date());
    const activeSchoolId = await this.chooseActiveSchool(user.id);

    const created = await this.sessions.create({
      userId: user.id,
      activeSchoolId,
      ip: meta.ip,
      userAgent: meta.userAgent,
      csrfToken: meta.csrfToken,
    });
    await this.recordAudit({
      action: "auth.email_verified",
      schoolId: activeSchoolId,
      actorUserId: user.id,
      actorRole: activeSchoolId === null ? null : "school_admin",
    });
    const me = await this.buildAuthMe(verifiedUser.id, activeSchoolId);
    return { me, sid: created.token, maxAgeMs: created.maxAgeMs };
  }

  /**
   * `POST /auth/resend-verification` (P3-08): generic response for unknown or
   * already-verified emails; enforces the resend cooldown for real pending
   * accounts; invalidates the previous OTP and emails a fresh code.
   */
  async resendVerification(
    input: ResendVerificationInput,
  ): Promise<AuthStatus> {
    const user = await this.repo.findUserByEmail(input.email);
    if (user === null || user.emailVerifiedAt !== null) {
      return { status: "sent" };
    }
    const waitSeconds = await this.otp.remainingCooldownSeconds(user.id);
    if (waitSeconds > 0) {
      throw new AppError(
        "RATE_LIMITED",
        `Please wait ${waitSeconds} seconds before requesting a new code.`,
        { httpStatus: 429 },
      );
    }
    const issued = await this.otp.issue(user.id);
    await this.mail.sendVerificationOtp(user.email, toMailLocale(user.locale), {
      name: user.name,
      code: issued.code,
    });
    await this.recordAudit({
      action: "auth.verification_resent",
      actorUserId: user.id,
      actorRole: null,
    });
    return { status: "sent" };
  }

  /**
   * `POST /auth/login` (P3-09): generic 401 for unknown email / wrong
   * password / missing credential (dummy Argon2 verify keeps timing close),
   * `EMAIL_NOT_VERIFIED` for unverified emails, 403 for disabled accounts,
   * transparent rehash when Argon2 parameters changed, remember-me only for
   * roles that allow it (never school_admin/accountant), rotates any existing
   * cookie session, fixes active school when there is exactly one active
   * membership, audits success/failures and returns `AuthMe`.
   */
  async login(
    input: LoginInput,
    meta: ClientMeta & {
      readonly csrfToken: string;
      readonly existingSid?: string;
    },
  ): Promise<LoginResult> {
    const fail = async (actorUserId: string | null): Promise<never> => {
      await this.recordAudit({
        action: "auth.login_failed",
        actorUserId,
        actorRole: "anonymous",
        summary: { reason: "credentials" },
      });
      throw new AppError("UNAUTHENTICATED", "Invalid email or password.");
    };

    const user = await this.repo.findUserByEmail(input.email);
    if (user === null) {
      await this.passwords.dummyVerify(input.password);
      return fail(null);
    }
    const credential = await this.repo.findPasswordCredential(user.id);
    if (credential === null) {
      await this.passwords.dummyVerify(input.password);
      return fail(user.id);
    }
    const passwordOk = await this.passwords.verify(
      credential.passwordHash,
      input.password,
    );
    if (!passwordOk) return fail(user.id);

    if (user.status !== "active") {
      await this.recordAudit({
        action: "auth.login_failed",
        actorUserId: user.id,
        actorRole: "anonymous",
        summary: { reason: "disabled" },
      });
      throw new AppError(
        "FORBIDDEN",
        "Account suspended, contact your school admin.",
      );
    }
    if (user.emailVerifiedAt === null) {
      throw new AppError(
        "EMAIL_NOT_VERIFIED",
        "Verify your email address to continue.",
      );
    }

    await this.verifySecondFactor(user, input);

    // Transparent upgrade when Argon2 parameters changed (P3-03).
    if (this.passwords.needsRehash(credential.passwordHash)) {
      const upgraded = await this.passwords.hash(input.password);
      await this.repo.updatePasswordCredential(user.id, upgraded, new Date());
    }

    const memberships = await this.db.tenantTransaction(
      { userId: user.id },
      (tx) =>
        tx.schoolMembership.findMany({
          where: { userId: user.id, status: "active" },
          select: { role: true, schoolId: true },
        }),
    );
    const rememberMe =
      input.rememberMe === true &&
      !memberships.some((m) => REMEMBER_ME_ROLES.has(m.role));
    const activeSchoolId = await this.chooseActiveSchool(user.id);

    // Rotate: a valid session from the request cookie is revoked first.
    if (meta.existingSid !== undefined) {
      const previous = await this.sessions.validate(meta.existingSid);
      if (previous !== null) {
        await this.sessions.revokeSession(previous.session.id, "login_rotate");
      }
    }

    const created = await this.sessions.create({
      userId: user.id,
      activeSchoolId,
      ip: meta.ip,
      userAgent: meta.userAgent,
      csrfToken: meta.csrfToken,
      rememberMe,
    });
    await this.repo.updateLastLogin(user.id, new Date());
    const activeMembership =
      activeSchoolId === null
        ? null
        : (memberships.find((m) => m.schoolId === activeSchoolId) ?? null);
    await this.recordAudit({
      action: "auth.login",
      schoolId: activeSchoolId,
      actorUserId: user.id,
      actorRole: activeMembership?.role ?? null,
    });
    const me = await this.buildAuthMe(user.id, activeSchoolId);
    return { me, sid: created.token, rememberMe, maxAgeMs: created.maxAgeMs };
  }

  /** `POST /auth/logout` (P3-09): server-side revocation of the session. */
  async logout(sessionId: string, userId: string): Promise<AuthStatus> {
    await this.sessions.revokeSession(sessionId, "logout");
    await this.recordAudit({
      action: "auth.logout",
      actorUserId: userId,
    });
    return { status: "ok" };
  }

  /** `POST /auth/forgot-password` (P3-10): always generic, never reveals existence. */
  async forgotPassword(
    input: ForgotPasswordInput,
    meta: ClientMeta,
  ): Promise<AuthStatus> {
    const now = new Date();
    const rawValue = randomBytes(32).toString("base64url");
    const tokenHash = createHash("sha256").update(rawValue, "utf8").digest();
    const user = await this.repo.findUserByEmail(input.email);
    if (user === null) {
      // Same hashing work as the real path (timing parity, S-07).
      createHash("sha256").update(tokenHash).digest();
      return { status: "sent" };
    }
    await this.repo.invalidateUnusedResetTokens(user.id, now);
    await this.repo.createResetToken({
      userId: user.id,
      tokenHash,
      expiresAt: new Date(
        now.getTime() + this.config.PASSWORD_RESET_TTL_MINUTES * 60_000,
      ),
      requestedIp: meta.ip,
    });
    const resetUrl = `${this.config.FRONTEND_URL}/reset-password?token=${rawValue}`;
    await this.mail.sendPasswordReset(user.email, toMailLocale(user.locale), {
      name: user.name,
      resetUrl,
    });
    await this.recordAudit({
      action: "auth.password_reset_requested",
      actorUserId: user.id,
      actorRole: null,
    });
    return { status: "sent" };
  }

  /**
   * `POST /auth/reset-password` (P3-10, Business Spec §4.1.1): token is
   * single-use + ≤30 min; password policy enforced before consuming the
   * token; in one transaction the token is marked used, the credential
   * updated and every session of the user revoked; notification email and
   * audit follow the commit.
   */
  async resetPassword(input: ResetPasswordInput): Promise<AuthStatus> {
    const tokenHash = createHash("sha256").update(input.token, "utf8").digest();
    const row = await this.repo.findResetTokenByHash(tokenHash);
    const invalid = (): AppError =>
      new AppError(
        "VALIDATION_ERROR",
        "This reset link is invalid or has expired.",
        {
          httpStatus: 400,
          fieldErrors: { token: "Generic invalid token message" },
        },
      );
    if (
      row === null ||
      row.usedAt !== null ||
      row.expiresAt.getTime() <= Date.now()
    ) {
      throw invalid();
    }
    const user = await this.repo.findUserById(row.userId);
    if (user === null) throw invalid();
    this.passwords.assertPolicy(input.password, { email: user.email });

    const newHash = await this.passwords.hash(input.password);
    const now = new Date();
    await this.db.$transaction(async (tx) => {
      const consumed = await tx.passwordResetToken.updateMany({
        where: { id: row.id, usedAt: null },
        data: { usedAt: now },
      });
      if (consumed.count !== 1) throw invalid();
      await tx.passwordCredential.update({
        where: { userId: user.id },
        data: { passwordHash: newHash, passwordChangedAt: now },
      });
      await tx.authSession.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: now, revokedReason: "password_reset" },
      });
    });

    await this.mail.sendPasswordChanged(user.email, toMailLocale(user.locale), {
      name: user.name,
    });
    await this.recordAudit({
      action: "auth.password_reset",
      actorUserId: user.id,
      actorRole: null,
    });
    return { status: "ok" };
  }

  private googleRedirectUri(): string {
    if (this.config.GOOGLE_REDIRECT_URI !== undefined) {
      return this.config.GOOGLE_REDIRECT_URI;
    }
    return (
      this.config.API_BASE_URL.replace(/\/+$/g, "") +
      "/api/v1/auth/google/callback"
    );
  }

  private sha256(value: string): Buffer {
    return createHash("sha256").update(value, "utf8").digest();
  }

  /**
   * `GET /auth/google` (P3-11): creates a single-use OAuth flow state
   * (hashed state + nonce, AES-GCM-encrypted PKCE verifier, optional safe
   * `next` path, 10 min expiry) and returns the Google authorization URL.
   */
  async googleStart(nextPath?: string): Promise<{ redirectUrl: string }> {
    const now = new Date();
    const stateValue = randomBytes(32).toString("base64url");
    const nonceValue = randomBytes(32).toString("base64url");
    const verifierValue = randomBytes(32).toString("base64url");
    const challengeValue = this.sha256(verifierValue).toString("base64url");
    await this.repo.createOAuthFlowState({
      stateHash: this.sha256(stateValue),
      nonceHash: this.sha256(nonceValue),
      codeVerifierEnc: encryptSecret(verifierValue, this.config.SESSION_SECRET),
      nextPath: safeNextPath(nextPath),
      expiresAt: new Date(now.getTime() + 10 * 60_000),
    });
    const redirectUrl = await this.google.buildAuthorizationUrl({
      state: stateValue,
      nonce: nonceValue,
      codeChallenge: challengeValue,
      redirectUri: this.googleRedirectUri(),
    });
    return { redirectUrl };
  }

  /**
   * Links/logs in the Google identity (P3-11): identity is
   * `oauth_accounts(provider, provider_user_id)` (email changes keep the
   * identity); a new email creates a verified user + linked account; an
   * existing verified account is linked by email; an existing unverified
   * password account is never auto-merged (`account_exists_unverified`).
   */
  private async resolveGoogleUser(
    claims: GoogleClaims,
    allowEmailLookup = true,
  ): Promise<string | null> {
    const linked = await this.repo.findOAuthAccount("google", claims.sub);
    if (linked !== null) return linked.userId;

    if (allowEmailLookup) {
      const existing = await this.repo.findUserByEmail(claims.email);
      if (existing !== null) {
        if (existing.emailVerifiedAt === null) return null;
        try {
          await this.repo.createOAuthAccount({
            userId: existing.id,
            provider: "google",
            providerUserId: claims.sub,
            emailAtLink: claims.email,
          });
          return existing.id;
        } catch (error) {
          if (
            error instanceof Prisma.PrismaClientKnownRequestError &&
            error.code === "P2002"
          ) {
            const raced = await this.repo.findOAuthAccount(
              "google",
              claims.sub,
            );
            if (raced !== null) return raced.userId;
            return this.resolveGoogleUser(claims, false);
          }
          throw error;
        }
      }
    }

    try {
      const created = await this.db.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: {
            email: claims.email,
            name: claims.name ?? claims.email.split("@")[0] ?? "Google User",
            emailVerifiedAt: new Date(),
            locale: "bn",
          },
        });
        await tx.oauthAccount.create({
          data: {
            userId: user.id,
            provider: "google",
            providerUserId: claims.sub,
            emailAtLink: claims.email,
          },
        });
        return user;
      });
      return created.id;
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        return this.resolveGoogleUser(claims, true);
      }
      throw error;
    }
  }

  /**
   * `GET /auth/google/callback` (P3-11): validates single-use state + nonce,
   * exchanges the code with the PKCE verifier, applies the linking rules and
   * starts a session. All failures become safe frontend error redirects.
   */
  async googleCallback(
    input: {
      readonly code?: string;
      readonly state?: string;
      readonly error?: string;
    },
    meta: ClientMeta & { readonly csrfToken: string },
  ): Promise<{ redirectUrl: string; sid?: string; maxAgeMs?: number }> {
    const frontend = this.config.FRONTEND_URL.replace(/\/+$/g, "");
    const errorRedirect = (code: string) => ({
      redirectUrl: `${frontend}/auth/error?code=${code}`,
    });

    if (
      input.error !== undefined ||
      input.code === undefined ||
      input.state === undefined
    ) {
      return errorRedirect(
        input.error === "access_denied" ? "access_denied" : "state_mismatch",
      );
    }

    const now = new Date();
    const flow = await this.repo.findOAuthFlowStateByHash(
      this.sha256(input.state),
    );
    if (
      flow === null ||
      flow.consumedAt !== null ||
      flow.expiresAt.getTime() <= now.getTime()
    ) {
      return errorRedirect("state_mismatch");
    }
    const consumed = await this.repo.consumeOAuthFlowState(flow.id, now);
    if (consumed !== 1) return errorRedirect("state_mismatch");

    let claims: GoogleClaims;
    try {
      const verifierValue = decryptSecret(
        Buffer.from(flow.codeVerifierEnc),
        this.config.SESSION_SECRET,
      );
      claims = await this.google.exchangeCode({
        code: input.code,
        state: input.state,
        codeVerifier: verifierValue,
        redirectUri: this.googleRedirectUri(),
      });
    } catch {
      return errorRedirect("google_failed");
    }

    if (
      claims.nonce === undefined ||
      !this.sha256(claims.nonce).equals(Buffer.from(flow.nonceHash))
    ) {
      return errorRedirect("state_mismatch");
    }
    if (
      claims.email_verified !== true ||
      claims.email.length === 0 ||
      claims.sub.length === 0
    ) {
      return errorRedirect("google_unverified_email");
    }

    const userId = await this.resolveGoogleUser(claims);
    if (userId === null) return errorRedirect("account_exists_unverified");

    // Super Admin accounts must always pass the TOTP/recovery-code step
    // (D-4); Google identity alone is never a second-factor bypass.
    const account = await this.repo.findUserById(userId);
    if (account?.platformRole === "super_admin") {
      await this.recordAudit({
        action: "auth.login_failed",
        actorUserId: userId,
        actorRole: "super_admin",
        summary: { reason: "google_totp_required" },
      });
      return errorRedirect("google_failed");
    }

    const activeSchoolId = await this.chooseActiveSchool(userId);
    const created = await this.sessions.create({
      userId,
      activeSchoolId,
      ip: meta.ip,
      userAgent: meta.userAgent,
      csrfToken: meta.csrfToken,
    });
    await this.repo.updateLastLogin(userId, new Date());
    await this.recordAudit({
      action: "auth.google_login",
      schoolId: activeSchoolId,
      actorUserId: userId,
      actorRole: null,
    });
    return {
      redirectUrl: `${frontend}${flow.nextPath ?? "/app/dashboard"}`,
      sid: created.token,
      maxAgeMs: created.maxAgeMs,
    };
  }

  /**
   * Super Admin second factor (P3-14, D-4): a TOTP code (first valid code
   * confirms a fresh enrolment) or a single-use recovery code is required.
   */
  private async verifySecondFactor(
    user: User,
    input: LoginInput,
  ): Promise<void> {
    if (user.platformRole !== "super_admin") return;
    const credential = await this.repo.findTotpCredential(user.id);
    if (credential === null) {
      await this.recordAudit({
        action: "auth.login_failed",
        actorUserId: user.id,
        actorRole: "super_admin",
        summary: { reason: "totp_not_enrolled" },
      });
      throw new AppError(
        "FORBIDDEN",
        "TOTP enrolment required for this account.",
      );
    }
    const fail = async (): Promise<never> => {
      await this.recordAudit({
        action: "auth.login_failed",
        actorUserId: user.id,
        actorRole: "super_admin",
        summary: { reason: "totp" },
      });
      throw new AppError(
        "UNAUTHENTICATED",
        "Invalid or expired verification code.",
      );
    };
    if (typeof input.totpCode === "string") {
      const secretValue = this.totp.decryptSecretValue(
        Buffer.from(credential.secretEnc),
      );
      const ok = await this.totp.verifyCode(secretValue, input.totpCode);
      if (!ok) return fail();
      if (credential.confirmedAt === null) {
        await this.repo.confirmTotpCredential(user.id, new Date());
      }
      return;
    }
    if (typeof input.recoveryCode === "string") {
      const hash = this.totp.hashRecoveryCode(input.recoveryCode);
      const row = await this.repo.findRecoveryCode(user.id, hash);
      if (row === null || row.usedAt !== null) return fail();
      const consumed = await this.repo.consumeRecoveryCode(row.id, new Date());
      if (consumed !== 1) return fail();
      return;
    }
    throw new AppError("UNAUTHENTICATED", "A verification code is required.");
  }

  /** `GET /auth/sessions` (P3-12): active sessions of the current user. */
  async listSessions(
    userId: string,
    currentSessionId: string,
  ): Promise<SessionInfo[]> {
    const rows = await this.sessions.listActiveSessions(userId);
    return rows.map((row) =>
      this.sessions.toSessionInfo(row, currentSessionId),
    );
  }

  /** `DELETE /auth/sessions/:id` (P3-12): revoke one own session. */
  async revokeOwnSession(
    userId: string,
    sessionId: string,
  ): Promise<AuthStatus> {
    const target = await this.sessions.findSessionForUser(sessionId, userId);
    if (target === null) throw new AppError("NOT_FOUND");
    await this.sessions.revokeSession(sessionId, "user_revoked");
    await this.recordAudit({
      action: "auth.session_revoked",
      actorUserId: userId,
      targetType: "session",
      targetId: sessionId,
    });
    return { status: "revoked" };
  }

  /** `DELETE /auth/sessions` (P3-12): revoke all other sessions. */
  async revokeOtherSessions(
    userId: string,
    currentSessionId: string,
  ): Promise<RevokeOthersResult> {
    const revoked = await this.sessions.revokeAllForUser(
      userId,
      "user_revoked_others",
      currentSessionId,
    );
    await this.recordAudit({
      action: "auth.sessions_revoked_others",
      actorUserId: userId,
      summary: { revoked },
    });
    return { revoked };
  }

  /**
   * `POST /auth/password` (P3-12): requires the current password, enforces
   * the policy, rehashes, marks the current session re-authenticated,
   * revokes every other session and sends the notification email.
   */
  async changePassword(
    userId: string,
    currentSessionId: string,
    input: ChangePasswordInput,
  ): Promise<AuthStatus> {
    const user = await this.repo.findUserById(userId);
    if (user === null) throw new AppError("UNAUTHENTICATED");
    const credential = await this.repo.findPasswordCredential(userId);
    if (credential === null) {
      throw new AppError(
        "FORBIDDEN",
        "Password change is not available for this account.",
      );
    }
    const currentOk = await this.passwords.verify(
      credential.passwordHash,
      input.currentPassword,
    );
    if (!currentOk) {
      throw new AppError("VALIDATION_ERROR", "Current password is incorrect.", {
        fieldErrors: { currentPassword: "Current password is incorrect." },
      });
    }
    this.passwords.assertPolicy(input.newPassword, { email: user.email });
    if (input.newPassword === input.currentPassword) {
      throw new AppError("VALIDATION_ERROR", "Password policy not met.", {
        fieldErrors: {
          newPassword:
            "New password must be different from the current password.",
        },
      });
    }
    const newHash = await this.passwords.hash(input.newPassword);
    const now = new Date();
    await this.db.$transaction(async (tx) => {
      await tx.passwordCredential.update({
        where: { userId },
        data: { passwordHash: newHash, passwordChangedAt: now },
      });
      await tx.authSession.update({
        where: { id: currentSessionId },
        data: { reauthAt: now },
      });
      await tx.authSession.updateMany({
        where: { userId, revokedAt: null, id: { not: currentSessionId } },
        data: { revokedAt: now, revokedReason: "password_change" },
      });
    });
    await this.mail.sendPasswordChanged(user.email, toMailLocale(user.locale), {
      name: user.name,
    });
    await this.recordAudit({
      action: "auth.password_changed",
      actorUserId: userId,
    });
    return { status: "ok" };
  }
}

/** Only same-origin relative paths are accepted for post-login redirects. */
export function safeNextPath(value: string | undefined): string | null {
  if (typeof value !== "string") return null;
  if (!value.startsWith("/") || value.startsWith("//")) return null;
  if (value.includes("\\") || value.length > 512) return null;
  return value;
}
