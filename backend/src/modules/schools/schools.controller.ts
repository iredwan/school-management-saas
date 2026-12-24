import { Body, Controller, Get, Inject, Patch } from "@nestjs/common";
import {
  UpdateSchoolSchema,
  UpdateSchoolSettingsSchema,
  type SchoolProfile,
  type SchoolSettings,
  type UpdateSchoolInput,
  type UpdateSchoolSettingsInput,
} from "@sms/contracts";
import { Audit } from "../../common/decorators/audit.decorator.js";
import { Authenticated } from "../../common/decorators/authenticated.decorator.js";
import {
  CurrentTenant,
  type CurrentTenantData,
} from "../../common/decorators/current-tenant.decorator.js";
import { RequirePermission } from "../../common/decorators/require-permission.decorator.js";
import { AppError } from "../../common/errors/app-error.js";
import { SchoolsService } from "./schools.service.js";

function requireSchool(tenant: CurrentTenantData): string {
  if (tenant.schoolId === undefined) throw new AppError("FORBIDDEN");
  return tenant.schoolId;
}

/**
 * School profile & settings (P5-01). The school id always comes from the
 * session-derived tenant context (TenantGuard, P5-02). Any active member may
 * read the school profile (name/timezone/currency drive the UI); changing the
 * school or its policies requires `users.manage` (School Admin).
 */
@Controller("schools")
export class SchoolsController {
  constructor(
    @Inject(SchoolsService) private readonly schools: SchoolsService,
  ) {}

  @Authenticated()
  @Get("current")
  getCurrent(
    @CurrentTenant() tenant: CurrentTenantData,
  ): Promise<SchoolProfile> {
    return this.schools.getCurrent(
      { schoolId: tenant.schoolId },
      requireSchool(tenant),
    );
  }

  @RequirePermission("users.manage")
  @Patch("current")
  @Audit({ action: "school.updated", targetType: "school" })
  updateCurrent(
    @Body({ schema: UpdateSchoolSchema }) body: UpdateSchoolInput,
    @CurrentTenant() tenant: CurrentTenantData,
  ): Promise<SchoolProfile> {
    return this.schools.updateCurrent(
      { schoolId: tenant.schoolId },
      requireSchool(tenant),
      body,
    );
  }

  @RequirePermission("users.manage")
  @Get("current/settings")
  getSettings(
    @CurrentTenant() tenant: CurrentTenantData,
  ): Promise<SchoolSettings> {
    return this.schools.getSettings(
      { schoolId: tenant.schoolId },
      requireSchool(tenant),
    );
  }

  @RequirePermission("users.manage")
  @Patch("current/settings")
  @Audit({ action: "school.settings_updated", targetType: "school_settings" })
  updateSettings(
    @Body({ schema: UpdateSchoolSettingsSchema })
    body: UpdateSchoolSettingsInput,
    @CurrentTenant() tenant: CurrentTenantData,
  ): Promise<SchoolSettings> {
    return this.schools.updateSettings(
      { schoolId: tenant.schoolId },
      requireSchool(tenant),
      body,
    );
  }
}
