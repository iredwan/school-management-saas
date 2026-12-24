import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Query,
} from "@nestjs/common";
import {
  AcademicYearListQuerySchema,
  CreateAcademicYearSchema,
  UpdateAcademicYearSchema,
  type AcademicYear,
  type AcademicYearList,
  type AcademicYearListQuery,
  type CreateAcademicYearInput,
  type UpdateAcademicYearInput,
} from "@sms/contracts";
import { Audit } from "../../common/decorators/audit.decorator.js";
import { Authenticated } from "../../common/decorators/authenticated.decorator.js";
import {
  CurrentTenant,
  type CurrentTenantData,
} from "../../common/decorators/current-tenant.decorator.js";
import {
  CurrentUser,
  type CurrentUserData,
} from "../../common/decorators/current-user.decorator.js";
import { RequirePermission } from "../../common/decorators/require-permission.decorator.js";
import { AcademicsService } from "./academics.service.js";
import {
  requireSchoolId,
  requireUuid,
  tenantCtxOf,
} from "./academics.helpers.js";

/**
 * Academic years (P7-02, Business Spec §7.2, US-010). Any active member may
 * read; creating/editing/setting current/deleting requires School Admin
 * (`users.manage`, the admin-level key — no new permission key invented).
 */
@Controller("academic-years")
export class AcademicYearsController {
  constructor(
    @Inject(AcademicsService) private readonly academics: AcademicsService,
  ) {}

  @Authenticated()
  @Get()
  list(
    @Query({ schema: AcademicYearListQuerySchema })
    query: AcademicYearListQuery,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<AcademicYearList> {
    return this.academics.listAcademicYears(
      tenantCtxOf(tenant, user),
      requireSchoolId(tenant.schoolId),
      query,
    );
  }

  @Authenticated()
  @Get(":id")
  getOne(
    @Param("id") id: string,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<AcademicYear> {
    return this.academics.getAcademicYear(
      tenantCtxOf(tenant, user),
      requireUuid(id),
    );
  }

  @RequirePermission("users.manage")
  @Post()
  @HttpCode(201)
  @Audit({ action: "academic_year.created", targetType: "academic_year" })
  create(
    @Body({ schema: CreateAcademicYearSchema }) body: CreateAcademicYearInput,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<AcademicYear> {
    return this.academics.createAcademicYear(
      tenantCtxOf(tenant, user),
      requireSchoolId(tenant.schoolId),
      body,
    );
  }

  @RequirePermission("users.manage")
  @Patch(":id")
  @Audit({ action: "academic_year.updated", targetType: "academic_year" })
  update(
    @Param("id") id: string,
    @Body({ schema: UpdateAcademicYearSchema }) body: UpdateAcademicYearInput,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<AcademicYear> {
    return this.academics.updateAcademicYear(
      tenantCtxOf(tenant, user),
      requireUuid(id),
      body,
    );
  }

  @RequirePermission("users.manage")
  @Post(":id/set-current")
  @HttpCode(200)
  @Audit({ action: "academic_year.set_current", targetType: "academic_year" })
  setCurrent(
    @Param("id") id: string,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<AcademicYear> {
    return this.academics.setCurrentAcademicYear(
      tenantCtxOf(tenant, user),
      requireUuid(id),
    );
  }

  @RequirePermission("users.manage")
  @Delete(":id")
  @Audit({ action: "academic_year.deleted", targetType: "academic_year" })
  remove(
    @Param("id") id: string,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<AcademicYear> {
    return this.academics.deleteAcademicYear(
      tenantCtxOf(tenant, user),
      requireUuid(id),
    );
  }
}
