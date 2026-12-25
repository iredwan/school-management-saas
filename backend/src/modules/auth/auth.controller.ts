import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  Req,
  Res,
} from "@nestjs/common";
import {
  ActiveSchoolSchema,
  ChangePasswordSchema,
  ForgotPasswordSchema,
  LoginSchema,
  RegisterSchema,
  ResendVerificationSchema,
  ResetPasswordSchema,
  VerifyEmailSchema,
  type AuthMe,
  type ActiveSchoolInput,
  type AuthStatus,
  type ChangePasswordInput,
  type CsrfToken,
  type ForgotPasswordInput,
  type LoginInput,
  type ResetPasswordInput,
  type RevokeOthersResult,
  type SessionInfo,
  type RegisterInput,
  type ResendVerificationInput,
  type VerifyEmailInput,
} from "@sms/contracts";
import type { Request, Response } from "express";
import { APP_CONFIG, type AppConfig } from "../../config/env.schema.js";
import { AllowUnverified } from "../../common/decorators/allow-unverified.decorator.js";
import { Authenticated } from "../../common/decorators/authenticated.decorator.js";
import { Public } from "../../common/decorators/public.decorator.js";
import { SkipTenant } from "../../common/decorators/skip-tenant.decorator.js";
import { AppError } from "../../common/errors/app-error.js";
import { RateLimit } from "../../common/throttle/throttle.config.js";
import { AuthService } from "./auth.service.js";
import type { AuthenticatedRequest } from "./auth.types.js";
import {
  CSRF_COOKIE_NAME,
  clearSessionCookie,
  ensureCsrfCookie,
  readSessionToken,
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

  /** Signs in with email/password and starts a session (P3-09). */
  @Public()
  @Post("login")
  @HttpCode(200)
  @RateLimit("login", "loginAccount")
  async login(
    @Body({ schema: LoginSchema }) body: LoginInput,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthMe> {
    const existingSid = readSessionToken(req, this.config);
    const result = await this.auth.login(body, {
      ...clientMeta(req),
      csrfToken: csrfValue(req),
      ...(existingSid === undefined ? {} : { existingSid }),
    });
    setSessionCookie(res, this.config, result.sid, {
      rememberMe: result.rememberMe,
      maxAgeMs: result.maxAgeMs,
    });
    return result.me;
  }

  /** Revokes the current session server-side (P3-09). */
  @Authenticated()
  @AllowUnverified()
  @SkipTenant()
  @Post("logout")
  @HttpCode(200)
  async logout(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthStatus> {
    const auth = (req as AuthenticatedRequest).auth;
    if (auth === undefined) throw new AppError("UNAUTHENTICATED");
    const result = await this.auth.logout(auth.session.id, auth.user.id);
    clearSessionCookie(res, this.config);
    return result;
  }

  /** Current user, memberships, active school and permissions (P3-09). */
  @Authenticated()
  @AllowUnverified()
  @SkipTenant()
  @Get("me")
  getMe(@Req() req: Request): Promise<AuthMe> {
    const auth = (req as AuthenticatedRequest).auth;
    if (auth === undefined) throw new AppError("UNAUTHENTICATED");
    return this.auth.buildAuthMe(
      auth.user.id,
      auth.session.activeSchoolId,
      auth.session.supportSchoolId ?? null,
    );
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
  /** Always-generic password reset request (P3-10). */
  @Public()
  @Post("forgot-password")
  @HttpCode(200)
  @RateLimit("forgotPassword")
  forgotPassword(
    @Body({ schema: ForgotPasswordSchema }) body: ForgotPasswordInput,
    @Req() req: Request,
  ): Promise<AuthStatus> {
    return this.auth.forgotPassword(body, clientMeta(req));
  }

  /** Consumes a single-use reset token, updates the password and revokes all sessions (P3-10). */
  @Public()
  @Post("reset-password")
  @HttpCode(200)
  @RateLimit("login")
  resetPassword(
    @Body({ schema: ResetPasswordSchema }) body: ResetPasswordInput,
  ): Promise<AuthStatus> {
    return this.auth.resetPassword(body);
  }
  /** Starts the Google OIDC flow (302 to Google; P3-11). */
  @Public()
  @Get("google")
  async googleStart(
    @Query("next") next: unknown,
    @Res() res: Response,
  ): Promise<void> {
    const started = await this.auth.googleStart(
      typeof next === "string" ? next : undefined,
    );
    res.redirect(302, started.redirectUrl);
  }

  /** Google OIDC callback: links/signs in and redirects to the frontend. */
  @Public()
  @Get("google/callback")
  async googleCallback(
    @Req() req: Request,
    @Query() query: Record<string, unknown>,
    @Res() res: Response,
  ): Promise<void> {
    const csrfValue = ensureCsrfCookie(req, res, this.config);
    const result = await this.auth.googleCallback(
      {
        code: typeof query.code === "string" ? query.code : undefined,
        state: typeof query.state === "string" ? query.state : undefined,
        error: typeof query.error === "string" ? query.error : undefined,
      },
      { ...clientMeta(req), csrfToken: csrfValue },
    );
    if (result.sid !== undefined) {
      setSessionCookie(res, this.config, result.sid, {
        rememberMe: false,
        maxAgeMs: result.maxAgeMs ?? 0,
      });
    }
    res.redirect(302, result.redirectUrl);
  }
  /** Lists the current user's active sessions (P3-12). */
  @Authenticated()
  @AllowUnverified()
  @SkipTenant()
  @Get("sessions")
  async listSessions(@Req() req: Request): Promise<{ items: SessionInfo[] }> {
    const auth = (req as AuthenticatedRequest).auth;
    if (auth === undefined) throw new AppError("UNAUTHENTICATED");
    const items = await this.auth.listSessions(auth.user.id, auth.session.id);
    return { items };
  }

  /** Revokes all of the current user's other sessions (P3-12). */
  @Authenticated()
  @AllowUnverified()
  @SkipTenant()
  @Delete("sessions")
  async revokeOtherSessions(@Req() req: Request): Promise<RevokeOthersResult> {
    const auth = (req as AuthenticatedRequest).auth;
    if (auth === undefined) throw new AppError("UNAUTHENTICATED");
    return this.auth.revokeOtherSessions(auth.user.id, auth.session.id);
  }

  /** Revokes one own session (404 for unknown/foreign ids; P3-12). */
  @Authenticated()
  @AllowUnverified()
  @SkipTenant()
  @Delete("sessions/:id")
  async revokeSession(
    @Param("id") sessionId: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthStatus> {
    const auth = (req as AuthenticatedRequest).auth;
    if (auth === undefined) throw new AppError("UNAUTHENTICATED");
    const result = await this.auth.revokeOwnSession(auth.user.id, sessionId);
    if (sessionId === auth.session.id) {
      clearSessionCookie(res, this.config);
    }
    return result;
  }

  /**
   * Switches the active school of the current session (P5-02, US-006). The
   * school id is verified against the user's memberships — never trusted.
   */
  @Authenticated()
  @SkipTenant()
  @Post("active-school")
  @HttpCode(200)
  async setActiveSchool(
    @Body({ schema: ActiveSchoolSchema }) body: ActiveSchoolInput,
    @Req() req: Request,
  ): Promise<AuthMe> {
    const auth = (req as AuthenticatedRequest).auth;
    if (auth === undefined) throw new AppError("UNAUTHENTICATED");
    return this.auth.setActiveSchool(
      auth.user.id,
      auth.session.id,
      body.schoolId,
    );
  }

  /** Changes the password (current password required; other sessions revoked; P3-12). */
  @Authenticated()
  @SkipTenant()
  @Post("password")
  @HttpCode(200)
  changePassword(
    @Body({ schema: ChangePasswordSchema }) body: ChangePasswordInput,
    @Req() req: Request,
  ): Promise<AuthStatus> {
    const auth = (req as AuthenticatedRequest).auth;
    if (auth === undefined) throw new AppError("UNAUTHENTICATED");
    return this.auth.changePassword(auth.user.id, auth.session.id, body);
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
