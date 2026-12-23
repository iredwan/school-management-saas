import { Inject, Injectable, Logger } from "@nestjs/common";
import { randomBytes } from "node:crypto";
import {
  permissionsForRole,
  type AuthMe,
  type AuthStatus,
  type MembershipRole,
  type RegisterInput,
  type ResendVerificationInput,
  type VerifyEmailInput,
} from "@sms/contracts";
import { APP_CONFIG, type AppConfig } from "../../config/env.schema.js";
import { AuditService } from "../../common/audit/audit.service.js";
import { AppError } from "../../common/errors/app-error.js";
import { PrismaService } from "../../database/prisma.service.js";
import { uuidv7 } from "../../common/util/uuid.js";
import { MailService } from "../mail/mail.service.js";
import type { MailLocale } from "../mail/mail.templates.js";
import type { Role } from "@sms/contracts";
import { Prisma } from "../../generated/prisma/client.js";
import { AuthRepository } from "./auth.repository.js";
import { OtpService } from "./otp/otp.service.js";
import { PasswordService } from "./password/password.service.js";
import { SessionService } from "./session/session.service.js";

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
   * Note (P3-07 Decisions log): the default grading scale is deferred to
   * P11-01 — `school_settings.default_grading_scale_id` stays NULL until the
   * grading tables exist.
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
        await tx.schoolSetting.create({ data: { schoolId } });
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
   */
  async buildAuthMe(
    userId: string,
    activeSchoolId: string | null,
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
      activeSchoolId,
      permissions:
        activeMembership === null
          ? []
          : permissionsForRole(activeMembership.role as Role),
    };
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
    if (user === null) {
      // Unknown email: same shape as a wrong code, no OTP state disclosed.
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
}
