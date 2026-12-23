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
  type AuthStatus,
  type CsrfToken,
  type RegisterInput,
} from "@sms/contracts";
import type { Request, Response } from "express";
import { APP_CONFIG, type AppConfig } from "../../config/env.schema.js";
import { Public } from "../../common/decorators/public.decorator.js";
import { RateLimit } from "../../common/throttle/throttle.config.js";
import { AuthService } from "./auth.service.js";
import { ensureCsrfCookie } from "./session/session-cookie.js";

/**
 * Auth endpoints (P3). This file grows one task at a time; P3-06 adds the
 * CSRF bootstrap route.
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
    const userAgent = req.headers["user-agent"];
    return this.auth.register(body, {
      ip: req.ip ?? null,
      userAgent: typeof userAgent === "string" ? userAgent : null,
    });
  }
}
