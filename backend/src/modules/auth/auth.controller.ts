import { Controller, Get, Inject, Req, Res } from "@nestjs/common";
import type { CsrfToken } from "@sms/contracts";
import type { Request, Response } from "express";
import { APP_CONFIG, type AppConfig } from "../../config/env.schema.js";
import { Public } from "../../common/decorators/public.decorator.js";
import { ensureCsrfCookie } from "./session/session-cookie.js";

/**
 * Auth endpoints (P3). This file grows one task at a time; P3-06 adds the
 * CSRF bootstrap route.
 */
@Controller("auth")
export class AuthController {
  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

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
}
