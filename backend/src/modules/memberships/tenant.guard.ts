import {
  Inject,
  Injectable,
  type CanActivate,
  type ExecutionContext,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { Role } from "@sms/contracts";
import { RequestContextService } from "../../common/context/request-context.service.js";
import { IS_PUBLIC_KEY } from "../../common/decorators/public.decorator.js";
import { SKIP_TENANT_KEY } from "../../common/decorators/skip-tenant.decorator.js";
import { AppError } from "../../common/errors/app-error.js";
import { PrismaService } from "../../database/prisma.service.js";
import type { AuthenticatedRequest } from "../auth/auth.types.js";
import { SessionService } from "../auth/session/session.service.js";

/**
 * Global tenant guard (P5-02, TRD §3.3 #9, 05_Schema §6 step 2).
 *
 * The active school always comes from the session (`active_school_id`), never
 * from body/query/header (S-03). On every request — no caching — it reads the
 * membership and the school row through the tenant-scoped client (RLS) and:
 *  - rejects a missing/removed/suspended membership with 403 FORBIDDEN;
 *  - rejects a suspended/archived school with 403 FORBIDDEN and revokes the
 *    user's sessions (S-19: suspension ends access immediately);
 *  - fills the CLS tenant context (`schoolId`, `role`, `platformMode:false`).
 *
 * `@Public()` routes and session-only routes marked `@SkipTenant()` pass.
 */
@Injectable()
export class TenantGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(PrismaService) private readonly db: PrismaService,
    @Inject(RequestContextService)
    private readonly requestContext: RequestContextService,
    @Inject(SessionService) private readonly sessions: SessionService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    const isPublic =
      this.reflector.getAllAndOverride<boolean | undefined>(
        IS_PUBLIC_KEY,
        targets,
      ) === true;
    if (isPublic) return true;
    const skipTenant =
      this.reflector.getAllAndOverride<boolean | undefined>(
        SKIP_TENANT_KEY,
        targets,
      ) === true;
    if (skipTenant) return true;

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const auth = request.auth;
    if (auth === undefined) throw new AppError("UNAUTHENTICATED");

    const schoolId = auth.session.activeSchoolId;
    if (schoolId === null) {
      throw new AppError("FORBIDDEN", "Select a school to continue.");
    }

    const ctx = { schoolId, userId: auth.user.id };
    const client = this.db.forTenant(ctx);
    const membership = await client.schoolMembership.findUnique({
      where: { schoolId_userId: { schoolId, userId: auth.user.id } },
    });
    if (membership === null) {
      // Not a member of the active school (e.g. removed): 404-free 403.
      throw new AppError("FORBIDDEN");
    }
    if (membership.status !== "active") {
      throw new AppError(
        "FORBIDDEN",
        "Your access to this school has been suspended. Contact your school admin.",
      );
    }

    const school = await client.school.findUnique({ where: { id: schoolId } });
    if (school === null) throw new AppError("FORBIDDEN");
    if (school.status === "suspended" || school.status === "archived") {
      // S-19: a suspended school loses access immediately.
      await this.sessions.revokeAllForUser(auth.user.id, "school_suspended");
      throw new AppError(
        "FORBIDDEN",
        "This school is suspended. Contact your platform administrator.",
      );
    }

    this.requestContext.setTenant({ schoolId, platformMode: false });
    this.requestContext.setUser({
      userId: auth.user.id,
      role: membership.role as Role,
    });
    return true;
  }
}
