import {
  Inject,
  Injectable,
  type CanActivate,
  type ExecutionContext,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { Request } from "express";
import { APP_CONFIG, type AppConfig } from "../../../config/env.schema.js";
import { RequestContextService } from "../../../common/context/request-context.service.js";
import { IS_PUBLIC_KEY } from "../../../common/decorators/public.decorator.js";
import { AppError } from "../../../common/errors/app-error.js";
import type { AuthenticatedRequest } from "../auth.types.js";
import { readSessionToken } from "../session/session-cookie.js";
import { SessionService } from "../session/session.service.js";

/**
 * Global session guard (P3-06, TRD §3.3 #7): resolves the session cookie,
 * validates the server-side session (revoked / idle / absolute expiry /
 * disabled user) and attaches `{ session, user }` to the request + CLS.
 * `@Public()` routes pass through untouched.
 */
@Injectable()
export class SessionGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(RequestContextService)
    private readonly requestContext: RequestContextService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic =
      this.reflector.getAllAndOverride<boolean | undefined>(IS_PUBLIC_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) === true;
    if (isPublic) return true;

    const request = context
      .switchToHttp()
      .getRequest<Request & AuthenticatedRequest>();
    const sid = readSessionToken(request, this.config);
    if (sid === undefined) {
      throw new AppError("UNAUTHENTICATED");
    }

    const validated = await this.sessions.validate(sid);
    if (validated === null) {
      throw new AppError("UNAUTHENTICATED");
    }

    request.auth = { session: validated.session, user: validated.user };
    this.requestContext.setUser({ userId: validated.user.id });
    this.requestContext.setSession({
      sessionId: validated.session.id,
      emailVerified: validated.user.emailVerifiedAt !== null,
      platformRole: validated.user.platformRole,
    });
    return true;
  }
}
