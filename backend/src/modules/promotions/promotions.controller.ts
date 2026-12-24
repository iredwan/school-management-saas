import {
  Body,
  Controller,
  Headers,
  HttpCode,
  Inject,
  Post,
} from "@nestjs/common";
import {
  PromotionRequestSchema,
  type PromotionExecuteResult,
  type PromotionPreview,
  type PromotionRequestInput,
} from "@sms/contracts";
import { Audit } from "../../common/decorators/audit.decorator.js";
import {
  CurrentTenant,
  type CurrentTenantData,
} from "../../common/decorators/current-tenant.decorator.js";
import {
  CurrentUser,
  type CurrentUserData,
} from "../../common/decorators/current-user.decorator.js";
import { Idempotent } from "../../common/decorators/idempotent.decorator.js";
import { RequirePermission } from "../../common/decorators/require-permission.decorator.js";
import {
  requireSchoolId,
  requireUserId,
  tenantCtxOf,
} from "../../common/http/tenant-helpers.js";
import { PromotionsService } from "./promotions.service.js";

/**
 * Year-end promotion (P8-07, US-024, AppFlow §5.4). Both routes require
 * `promotions.execute` (School Admin); execute requires an Idempotency-Key
 * header (WF-02) so a retry replays the stored result instead of promoting
 * twice.
 */
@Controller("promotions")
export class PromotionsController {
  constructor(
    @Inject(PromotionsService) private readonly promotions: PromotionsService,
  ) {}

  @RequirePermission("promotions.execute")
  @Post("preview")
  @HttpCode(200)
  preview(
    @Body({ schema: PromotionRequestSchema }) body: PromotionRequestInput,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<PromotionPreview> {
    return this.promotions.preview(tenantCtxOf(tenant, user), body);
  }

  @RequirePermission("promotions.execute")
  @Idempotent()
  @Post("execute")
  @HttpCode(200)
  @Audit({ action: "promotion.executed", targetType: "promotion_run" })
  execute(
    @Body({ schema: PromotionRequestSchema }) body: PromotionRequestInput,
    @Headers("idempotency-key") idempotencyKey: string | undefined,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<PromotionExecuteResult> {
    return this.promotions.execute(
      tenantCtxOf(tenant, user),
      requireSchoolId(tenant.schoolId),
      requireUserId(user),
      body,
      idempotencyKey ?? null,
    );
  }
}
