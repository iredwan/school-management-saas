import { Controller, Get, Inject, Query } from "@nestjs/common";
import {
  AuditLogQuerySchema,
  type AuditLogFeed,
  type AuditLogQuery,
} from "@sms/contracts";
import { Authenticated } from "../../common/decorators/authenticated.decorator.js";
import {
  CurrentTenant,
  type CurrentTenantData,
} from "../../common/decorators/current-tenant.decorator.js";
import {
  CurrentUser,
  type CurrentUserData,
} from "../../common/decorators/current-user.decorator.js";
import {
  requireUserId,
  tenantCtxOf,
} from "../../common/http/tenant-helpers.js";
import { DashboardService } from "./dashboard.service.js";

/**
 * Audit log viewer (P12-04, AppFlow §5.11, US-062). Read-only cursor feed
 * with server-side filters; non-`audit.read` roles (teachers) only ever see
 * their own actions. Every access is itself audited (`audit_logs.viewed`).
 */
@Controller("audit-logs")
export class AuditLogsController {
  constructor(
    @Inject(DashboardService) private readonly dashboard: DashboardService,
  ) {}

  @Authenticated()
  @Get()
  list(
    @Query({ schema: AuditLogQuerySchema }) query: AuditLogQuery,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<AuditLogFeed> {
    return this.dashboard.auditLogs(
      tenantCtxOf(tenant, user),
      {
        userId: requireUserId(user),
        role: user.role,
      },
      query,
    );
  }
}
