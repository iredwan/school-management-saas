import {
  Inject,
  Injectable,
  type CanActivate,
  type ExecutionContext,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { hasPermission, type Role } from "@sms/contracts";
import { RequestContextService } from "../../../common/context/request-context.service.js";
import { IS_PUBLIC_KEY } from "../../../common/decorators/public.decorator.js";
import { PERMISSION_KEY } from "../../../common/decorators/require-permission.decorator.js";
import { AppError } from "../../../common/errors/app-error.js";
import { PrismaService } from "../../../database/prisma.service.js";
import type { AuthenticatedRequest } from "../auth.types.js";

/**
 * Global permission guard (P3-06, TRD §3.3 #11): when a handler declares
 * `@RequirePermission(key)`, the user's active-school membership role must
 * grant that key. The role is read from `school_memberships` through the
 * tenant-scoped client (RLS) using the session's active school — never from
 * request input. Missing active school / membership → 403.
 */
@Injectable()
export class PermissionGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(PrismaService) private readonly db: PrismaService,
    @Inject(RequestContextService)
    private readonly requestContext: RequestContextService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    const isPublic =
      this.reflector.getAllAndOverride<boolean | undefined>(
        IS_PUBLIC_KEY,
        targets,
      ) === true;
    if (isPublic) return true;

    const required = this.reflector.getAllAndOverride<string | undefined>(
      PERMISSION_KEY,
      targets,
    );
    if (required === undefined) return true;

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const auth = request.auth;
    if (auth === undefined) throw new AppError("UNAUTHENTICATED");

    const schoolId = auth.session.activeSchoolId;
    if (schoolId === null) throw new AppError("FORBIDDEN");

    const membership = await this.db
      .forTenant({ schoolId, userId: auth.user.id })
      .schoolMembership.findUnique({
        where: {
          schoolId_userId: { schoolId, userId: auth.user.id },
        },
      });
    if (membership === null || membership.status !== "active") {
      throw new AppError("FORBIDDEN");
    }

    const role = membership.role as Role;
    if (!hasPermission(role, required as Parameters<typeof hasPermission>[1])) {
      throw new AppError("FORBIDDEN");
    }
    this.requestContext.setUser({ userId: auth.user.id, role });
    return true;
  }
}
