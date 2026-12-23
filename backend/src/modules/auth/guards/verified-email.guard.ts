import {
  Inject,
  Injectable,
  type CanActivate,
  type ExecutionContext,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { ALLOW_UNVERIFIED_KEY } from "../../../common/decorators/allow-unverified.decorator.js";
import { IS_PUBLIC_KEY } from "../../../common/decorators/public.decorator.js";
import { AppError } from "../../../common/errors/app-error.js";
import type { AuthenticatedRequest } from "../auth.types.js";

/**
 * Global verified-email guard (P3-06, Business Spec §4.1.1): an
 * authenticated user whose email is not verified gets 403
 * `EMAIL_NOT_VERIFIED` on every protected route except those explicitly
 * marked `@AllowUnverified()` (own profile/me, resend verification, logout).
 */
@Injectable()
export class VerifiedEmailGuard implements CanActivate {
  constructor(@Inject(Reflector) private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const targets = [context.getHandler(), context.getClass()];
    const isPublic =
      this.reflector.getAllAndOverride<boolean | undefined>(
        IS_PUBLIC_KEY,
        targets,
      ) === true;
    if (isPublic) return true;
    const allowUnverified =
      this.reflector.getAllAndOverride<boolean | undefined>(
        ALLOW_UNVERIFIED_KEY,
        targets,
      ) === true;
    if (allowUnverified) return true;

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (request.auth === undefined) {
      throw new AppError("UNAUTHENTICATED");
    }
    if (request.auth.user.emailVerifiedAt === null) {
      throw new AppError("EMAIL_NOT_VERIFIED");
    }
    return true;
  }
}
