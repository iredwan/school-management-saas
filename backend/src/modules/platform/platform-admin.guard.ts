import {
  Inject,
  Injectable,
  type CanActivate,
  type ExecutionContext,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { IS_PUBLIC_KEY } from "../../common/decorators/public.decorator.js";
import { PLATFORM_ADMIN_KEY } from "../../common/decorators/platform-admin.decorator.js";
import { AppError } from "../../common/errors/app-error.js";
import type { AuthenticatedRequest } from "../auth/auth.types.js";

/**
 * Platform Super Admin guard (P14-01, S-20). Runs after the session guard and
 * only enforces routes decorated with `@PlatformAdmin()`: the session's user
 * must carry `platform_role = super_admin`. Every other authenticated user
 * (school admins included) gets 403 — the school role bundle never grants
 * platform access.
 */
@Injectable()
export class PlatformAdminGuard implements CanActivate {
  constructor(@Inject(Reflector) private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const targets = [context.getHandler(), context.getClass()];
    const isPublic =
      this.reflector.getAllAndOverride<boolean | undefined>(
        IS_PUBLIC_KEY,
        targets,
      ) === true;
    if (isPublic) return true;
    const required =
      this.reflector.getAllAndOverride<boolean | undefined>(
        PLATFORM_ADMIN_KEY,
        targets,
      ) === true;
    if (!required) return true;

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const auth = request.auth;
    if (auth === undefined) throw new AppError("UNAUTHENTICATED");
    if (auth.user.platformRole !== "super_admin") {
      throw new AppError("FORBIDDEN");
    }
    return true;
  }
}
