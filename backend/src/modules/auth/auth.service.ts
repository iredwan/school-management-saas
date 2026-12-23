import { Inject, Injectable, Logger } from "@nestjs/common";
import { randomBytes } from "node:crypto";
import type { AuthStatus, RegisterInput } from "@sms/contracts";
import { APP_CONFIG, type AppConfig } from "../../config/env.schema.js";
import { AuditService } from "../../common/audit/audit.service.js";
import { PrismaService } from "../../database/prisma.service.js";
import { uuidv7 } from "../../common/util/uuid.js";
import { MailService } from "../mail/mail.service.js";
import type { MailLocale } from "../mail/mail.templates.js";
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
}
