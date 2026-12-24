import { Controller, Get, Inject, Query } from "@nestjs/common";
import {
  DashboardActivityQuerySchema,
  type DashboardActivity,
  type DashboardActivityQuery,
  type DashboardSummary,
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
  requireSchoolId,
  requireUserId,
  tenantCtxOf,
} from "../../common/http/tenant-helpers.js";
import { DashboardService } from "./dashboard.service.js";

/**
 * Dashboard endpoints (P12-03, AppFlow §5.1): an aggregate role-aware summary
 * and the recent-activity cursor feed. Any active member may call them; the
 * service hides cards the role may not see.
 */
@Controller("dashboard")
export class DashboardController {
  constructor(
    @Inject(DashboardService) private readonly dashboard: DashboardService,
  ) {}

  @Authenticated()
  @Get("summary")
  summary(
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<DashboardSummary> {
    return this.dashboard.summary(
      tenantCtxOf(tenant, user),
      requireSchoolId(tenant.schoolId),
      { userId: requireUserId(user), role: user.role },
    );
  }

  @Authenticated()
  @Get("activity")
  activity(
    @Query({ schema: DashboardActivityQuerySchema })
    query: DashboardActivityQuery,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<DashboardActivity> {
    return this.dashboard.activity(
      tenantCtxOf(tenant, user),
      {
        userId: requireUserId(user),
        role: user.role,
      },
      query,
    );
  }
}
