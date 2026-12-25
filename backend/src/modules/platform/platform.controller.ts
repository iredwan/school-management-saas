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
} from "@nestjs/common";
import type { Request } from "express";
import {
  PlatformAuditLogQuerySchema,
  PlatformSchoolActionSchema,
  PlatformSchoolQuerySchema,
  PlatformUserQuerySchema,
  SuspendPlatformSchoolSchema,
  type AuthStatus,
  type PlatformAuditLogFeed,
  type PlatformAuditLogQuery,
  type PlatformSchoolActionInput,
  type PlatformSchoolItem,
  type PlatformSchoolList,
  type PlatformSchoolQuery,
  type PlatformUserList,
  type PlatformUserQuery,
  type SupportContext,
  type SuspendPlatformSchoolInput,
} from "@sms/contracts";
import { Authenticated } from "../../common/decorators/authenticated.decorator.js";
import {
  CurrentUser,
  type CurrentUserData,
} from "../../common/decorators/current-user.decorator.js";
import { PlatformAdmin } from "../../common/decorators/platform-admin.decorator.js";
import { SkipTenant } from "../../common/decorators/skip-tenant.decorator.js";
import { AppError } from "../../common/errors/app-error.js";
import { requireUserId } from "../../common/http/tenant-helpers.js";
import { isUuid } from "../../common/util/uuid.js";
import type { AuthenticatedRequest } from "../auth/auth.types.js";
import { PlatformService } from "./platform.service.js";

function requireUuid(id: string): string {
  if (!isUuid(id)) throw new AppError("NOT_FOUND");
  return id;
}

/**
 * Platform administration API (P14-01, US-070, AppFlow §5.12). Super Admin
 * only (`@PlatformAdmin()` → 403 for everyone else); these routes carry no
 * active school — the cross-tenant reads run in `platform_mode` and are
 * audited. Support mode is entered here and resolved per request by
 * `TenantGuard`.
 */
@Controller("platform")
@Authenticated()
@SkipTenant()
@PlatformAdmin()
export class PlatformController {
  constructor(
    @Inject(PlatformService) private readonly platform: PlatformService,
  ) {}

  @Get("schools")
  listSchools(
    @Query({ schema: PlatformSchoolQuerySchema }) query: PlatformSchoolQuery,
    @CurrentUser() user: CurrentUserData,
  ): Promise<PlatformSchoolList> {
    return this.platform.listSchools(requireUserId(user), query);
  }

  @Post("schools/:id/approve")
  @HttpCode(200)
  approveSchool(
    @Param("id") id: string,
    @Body({ schema: PlatformSchoolActionSchema })
    body: PlatformSchoolActionInput,
    @CurrentUser() user: CurrentUserData,
  ): Promise<PlatformSchoolItem> {
    return this.platform.approveSchool(
      requireUserId(user),
      requireUuid(id),
      body,
    );
  }

  @Post("schools/:id/suspend")
  @HttpCode(200)
  suspendSchool(
    @Param("id") id: string,
    @Body({ schema: SuspendPlatformSchoolSchema })
    body: SuspendPlatformSchoolInput,
    @CurrentUser() user: CurrentUserData,
  ): Promise<PlatformSchoolItem> {
    return this.platform.suspendSchool(
      requireUserId(user),
      requireUuid(id),
      body,
    );
  }

  @Post("schools/:id/archive")
  @HttpCode(200)
  archiveSchool(
    @Param("id") id: string,
    @Body({ schema: PlatformSchoolActionSchema })
    body: PlatformSchoolActionInput,
    @CurrentUser() user: CurrentUserData,
  ): Promise<PlatformSchoolItem> {
    return this.platform.archiveSchool(
      requireUserId(user),
      requireUuid(id),
      body,
    );
  }

  /** Enters read-only support mode for one school (audited). */
  @Post("schools/:id/support")
  @HttpCode(200)
  startSupport(
    @Param("id") id: string,
    @CurrentUser() user: CurrentUserData,
    @Req() req: Request,
  ): Promise<SupportContext> {
    const auth = (req as AuthenticatedRequest).auth;
    if (auth === undefined) throw new AppError("UNAUTHENTICATED");
    return this.platform.startSupport(
      requireUserId(user),
      auth.session.id,
      requireUuid(id),
    );
  }

  /** Leaves support mode (idempotent; audited when it was active). */
  @Delete("support")
  @HttpCode(200)
  stopSupport(
    @CurrentUser() user: CurrentUserData,
    @Req() req: Request,
  ): Promise<AuthStatus> {
    const auth = (req as AuthenticatedRequest).auth;
    if (auth === undefined) throw new AppError("UNAUTHENTICATED");
    return this.platform.stopSupport(requireUserId(user), auth.session.id);
  }

  @Get("users")
  searchUsers(
    @Query({ schema: PlatformUserQuerySchema }) query: PlatformUserQuery,
    @CurrentUser() user: CurrentUserData,
  ): Promise<PlatformUserList> {
    return this.platform.searchUsers(requireUserId(user), query);
  }

  @Get("audit-logs")
  auditLogs(
    @Query({ schema: PlatformAuditLogQuerySchema })
    query: PlatformAuditLogQuery,
    @CurrentUser() user: CurrentUserData,
  ): Promise<PlatformAuditLogFeed> {
    return this.platform.auditFeed(requireUserId(user), query);
  }
}
