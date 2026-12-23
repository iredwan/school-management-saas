import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Post,
  Req,
  Res,
} from "@nestjs/common";
import {
  RegisterSchema,
  ResendVerificationSchema,
  VerifyEmailSchema,
  type AuthMe,
  type AuthStatus,
  type CsrfToken,
  type RegisterInput,
  type ResendVerificationInput,
  type VerifyEmailInput,
} from "@sms/contracts";
import type { Request, Response } from "express";
import { APP_CONFIG, type AppConfig } from "../../config/env.schema.js";
import { Public } from "../../common/decorators/public.decorator.js";
import { RateLimit } from "../../common/throttle/throttle.config.js";
import { AuthService } from "./auth.service.js";
import {
  CSRF_COOKIE_NAME,
  ensureCsrfCookie,
  setSessionCookie,
} from "./session/session-cookie.js";

/**
 * Auth endpoints (P3-06 csrf, P3-07 register, P3-08 verify/resend, P3-09
 * login/logout/me, P3-10 forgot/reset, P3-11 Google, P3-12 sessions).
 */
@Controller("auth")
export class AuthController {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(AuthService) private readonly auth: AuthService,
  ) {}

  /**
   * Issues (or returns) the double-submit CSRF cookie/value. A safe GET that
   * never mutates server state or the database.
   */
  @Public()
  @Get("csrf")
  getCsrf(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): CsrfToken {
    return { csrfToken: ensureCsrfCookie(req, res, this.config) };
  }

  /** Sign-up: user + pending school + admin membership + verification OTP. */
  @Public()
  @Post("register")
  @HttpCode(201)
  @RateLimit("register")
  register(
    @Body({ schema: RegisterSchema }) body: RegisterInput,
    @Req() req: Request,
  ): Promise<AuthStatus> {
    return this.auth.register(body, clientMeta(req));
  }

  /** Verifies the email OTP and auto-creates a session (P3-08). */
  @Public()
  @Post("verify-email")
  @HttpCode(200)
  @RateLimit("otpVerify")
  async verifyEmail(
    @Body({ schema: VerifyEmailSchema }) body: VerifyEmailInput,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthMe> {
    const result = await this.auth.verifyEmail(body, {
      ...clientMeta(req),
      csrfToken: csrfValue(req),
    });
    setSessionCookie(res, this.config, result.sid, {
      rememberMe: false,
      maxAgeMs: result.maxAgeMs,
    });
    return result.me;
  }

  /** Re-sends the verification OTP (cooldown enforced, generic response). */
  @Public()
  @Post("resend-verification")
  @HttpCode(200)
  @RateLimit("otpSend")
  resendVerification(
    @Body({ schema: ResendVerificationSchema }) body: ResendVerificationInput,
  ): Promise<AuthStatus> {
    return this.auth.resendVerification(body);
  }
}

function clientMeta(req: Request): {
  ip: string | null;
  userAgent: string | null;
} {
  const userAgent = req.headers["user-agent"];
  return {
    ip: req.ip ?? null,
    userAgent: typeof userAgent === "string" ? userAgent : null,
  };
}

function csrfValue(req: Request): string {
  const jar = req.cookies as Record<string, unknown> | undefined;
  const value = jar?.[CSRF_COOKIE_NAME];
  return typeof value === "string" ? value : "";
}
