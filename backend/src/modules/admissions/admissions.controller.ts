import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Query,
} from "@nestjs/common";
import {
  AdmissionListQuerySchema,
  AdmissionTransitionSchema,
  CreateAdmissionSchema,
  UpdateAdmissionSchema,
  type AdmissionApplication,
  type AdmissionList,
  type AdmissionListQuery,
  type AdmissionTransitionInput,
  type CreateAdmissionInput,
  type UpdateAdmissionInput,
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
import { RequirePermission } from "../../common/decorators/require-permission.decorator.js";
import {
  requireSchoolId,
  requireUserId,
  requireUuid,
  tenantCtxOf,
} from "../../common/http/tenant-helpers.js";
import { AdmissionsService } from "./admissions.service.js";

/**
 * Admission applications (P8-06, US-023, AppFlow §5.4). Every route requires
 * `admissions.review` (School Admin).
 */
@Controller("admissions")
export class AdmissionsController {
  constructor(
    @Inject(AdmissionsService) private readonly admissions: AdmissionsService,
  ) {}

  @RequirePermission("admissions.review")
  @Get()
  list(
    @Query({ schema: AdmissionListQuerySchema }) query: AdmissionListQuery,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<AdmissionList> {
    return this.admissions.listApplications(
      tenantCtxOf(tenant, user),
      requireSchoolId(tenant.schoolId),
      query,
    );
  }

  @RequirePermission("admissions.review")
  @Get(":id")
  getOne(
    @Param("id") id: string,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<AdmissionApplication> {
    return this.admissions.getApplication(
      tenantCtxOf(tenant, user),
      requireUuid(id),
    );
  }

  @RequirePermission("admissions.review")
  @Post()
  @HttpCode(201)
  @Audit({ action: "admission.created", targetType: "admission" })
  create(
    @Body({ schema: CreateAdmissionSchema }) body: CreateAdmissionInput,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<AdmissionApplication> {
    return this.admissions.createApplication(
      tenantCtxOf(tenant, user),
      requireSchoolId(tenant.schoolId),
      requireUserId(user),
      body,
    );
  }

  @RequirePermission("admissions.review")
  @Patch(":id")
  @Audit({ action: "admission.updated", targetType: "admission" })
  update(
    @Param("id") id: string,
    @Body({ schema: UpdateAdmissionSchema }) body: UpdateAdmissionInput,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<AdmissionApplication> {
    return this.admissions.updateApplication(
      tenantCtxOf(tenant, user),
      requireUuid(id),
      body,
    );
  }

  @RequirePermission("admissions.review")
  @Post(":id/transition")
  @HttpCode(200)
  @Audit({ action: "admission.transitioned", targetType: "admission" })
  transition(
    @Param("id") id: string,
    @Body({ schema: AdmissionTransitionSchema })
    body: AdmissionTransitionInput,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<AdmissionApplication> {
    return this.admissions.transition(
      tenantCtxOf(tenant, user),
      requireSchoolId(tenant.schoolId),
      requireUuid(id),
      requireUserId(user),
      body,
    );
  }
}
