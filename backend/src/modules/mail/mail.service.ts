import { Inject, Injectable, Logger } from "@nestjs/common";
import { APP_CONFIG, type AppConfig } from "../../config/env.schema.js";
import {
  existingAccountEmail,
  invitationEmail,
  passwordChangedEmail,
  passwordResetEmail,
  verificationOtpEmail,
  type InvitationTemplateParams,
  type MailLocale,
  type PasswordChangedTemplateParams,
  type RenderedMail,
} from "./mail.templates.js";

/** DI token for the nodemailer transport (overridden by a test double). */
export const MAIL_TRANSPORT = Symbol("MAIL_TRANSPORT");

export interface OutgoingMail {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
  readonly html?: string;
}

/**
 * Minimal transport surface used by MailService so tests can capture mail
 * without SMTP (the real nodemailer transport satisfies it).
 */
export interface MailTransport {
  sendMail(message: {
    from: string;
    to: string;
    subject: string;
    text: string;
    html?: string;
  }): Promise<unknown>;
}

const MAX_ATTEMPTS = 2;
const RETRY_DELAY_MS = 150;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Transactional email service (P3-02, TRD §3.5/§3.6). Failures are logged by
 * template name and error NAME only — never the recipient, body, OTP or reset
 * token. Sends are bounded by transport timeouts and one retry; callers treat
 * a `false` result as "try again later" without leaking provider details.
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(MAIL_TRANSPORT) private readonly transport: MailTransport,
  ) {}

  private get from(): string {
    return `${this.config.SMTP_FROM_NAME} <${this.config.SMTP_FROM_EMAIL}>`;
  }

  /** Sends one rendered mail. Returns false when delivery failed. */
  async send(
    to: string,
    rendered: RenderedMail,
    template: string,
  ): Promise<boolean> {
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      try {
        await this.transport.sendMail({
          from: this.from,
          to,
          subject: rendered.subject,
          text: rendered.text,
          html: rendered.html,
        });
        return true;
      } catch (error) {
        const reason = error instanceof Error ? error.name : "unknown";
        if (attempt === MAX_ATTEMPTS) {
          this.logger.warn(`mail delivery failed (${template}: ${reason})`);
          return false;
        }
        await sleep(RETRY_DELAY_MS);
      }
    }
    return false;
  }

  sendVerificationOtp(
    to: string,
    locale: MailLocale,
    params: { readonly name: string; readonly code: string },
  ): Promise<boolean> {
    return this.send(
      to,
      verificationOtpEmail(locale, {
        name: params.name,
        code: params.code,
        ttlMinutes: this.config.OTP_TTL_MINUTES,
      }),
      "verification_otp",
    );
  }

  sendPasswordReset(
    to: string,
    locale: MailLocale,
    params: { readonly name: string; readonly resetUrl: string },
  ): Promise<boolean> {
    return this.send(
      to,
      passwordResetEmail(locale, {
        name: params.name,
        resetUrl: params.resetUrl,
        ttlMinutes: this.config.PASSWORD_RESET_TTL_MINUTES,
      }),
      "password_reset",
    );
  }

  sendInvitation(
    to: string,
    locale: MailLocale,
    params: Omit<InvitationTemplateParams, "ttlHours">,
  ): Promise<boolean> {
    return this.send(
      to,
      invitationEmail(locale, { ...params, ttlHours: 72 }),
      "invitation",
    );
  }

  sendPasswordChanged(
    to: string,
    locale: MailLocale,
    params: PasswordChangedTemplateParams,
  ): Promise<boolean> {
    return this.send(
      to,
      passwordChangedEmail(locale, params),
      "password_changed",
    );
  }

  sendExistingAccountNotice(
    to: string,
    locale: MailLocale,
    params: { readonly resetUrl: string },
  ): Promise<boolean> {
    return this.send(
      to,
      existingAccountEmail(locale, params),
      "existing_account",
    );
  }
}
