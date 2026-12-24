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
  CreateSectionSchema,
  SectionListQuerySchema,
  UpdateSectionSchema,
  type CreateSectionInput,
  type Section,
  type SectionList,
  type SectionListQuery,
  type UpdateSectionInput,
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
 * Sections (P7-02): a section always belongs to a class of the same school
 * (composite FK). Reading is open to any active member; mutations require
 * School Admin (`users.manage`).
 */
@Controller("sections")
export class SectionsController {
  constructor(
    @Inject(AcademicsService) private readonly academics: AcademicsService,
  ) {}

  @Authenticated()
  @Get()
  list(
    @Query({ schema: SectionListQuerySchema }) query: SectionListQuery,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<SectionList> {
    return this.academics.listSections(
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
  ): Promise<Section> {
    return this.academics.getSection(
      tenantCtxOf(tenant, user),
      requireUuid(id),
    );
  }

  @RequirePermission("users.manage")
  @Post()
  @HttpCode(201)
  @Audit({ action: "section.created", targetType: "section" })
  create(
    @Body({ schema: CreateSectionSchema }) body: CreateSectionInput,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<Section> {
    return this.academics.createSection(
      tenantCtxOf(tenant, user),
      requireSchoolId(tenant.schoolId),
      body,
    );
  }

  @RequirePermission("users.manage")
  @Patch(":id")
  @Audit({ action: "section.updated", targetType: "section" })
  update(
    @Param("id") id: string,
    @Body({ schema: UpdateSectionSchema }) body: UpdateSectionInput,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<Section> {
    return this.academics.updateSection(
      tenantCtxOf(tenant, user),
      requireUuid(id),
      body,
    );
  }

  @RequirePermission("users.manage")
  @Delete(":id")
  @Audit({ action: "section.deleted", targetType: "section" })
  remove(
    @Param("id") id: string,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<Section> {
    return this.academics.deleteSection(
      tenantCtxOf(tenant, user),
      requireUuid(id),
    );
  }
}
