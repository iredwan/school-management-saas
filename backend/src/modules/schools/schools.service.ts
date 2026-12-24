import { Inject, Injectable } from "@nestjs/common";
import type {
  SchoolProfile,
  SchoolSettings,
  UpdateSchoolInput,
  UpdateSchoolSettingsInput,
} from "@sms/contracts";
import { AppError } from "../../common/errors/app-error.js";
import type { TenantCtx } from "../../database/tenant-context.js";
import type { School, SchoolSetting } from "../../generated/prisma/client.js";
import { SchoolsRepository } from "./schools.repository.js";

/** Maps the persisted school row to the API contract (no extra columns). */
export function toSchoolProfile(school: School): SchoolProfile {
  return {
    id: school.id,
    name: school.name,
    slug: school.slug,
    status: school.status,
    timezone: school.timezone,
    locale: school.locale === "en" ? "en" : "bn",
    currency: school.currency.trim(),
    version: school.version,
    suspendedAt: school.suspendedAt ? school.suspendedAt.toISOString() : null,
  };
}

/** Maps the persisted settings row to the API contract (bigint as string). */
export function toSchoolSettings(settings: SchoolSetting): SchoolSettings {
  return {
    attendanceEditWindowHours: settings.attendanceEditWindowHours,
    allowPaymentSelfVerify: settings.allowPaymentSelfVerify,
    studentCodeFormat: settings.studentCodeFormat,
    cancelledSessionsCountInPercentage:
      settings.cancelledSessionsCountInPercentage,
    storageQuotaBytes: settings.storageQuotaBytes.toString(),
    version: settings.version,
  };
}

/**
 * School profile & settings service (P5-01). The tenant is always taken from
 * the session context filled by TenantGuard (P5-02); updates are optimistic
 * on `version` and throw 409 CONFLICT on a stale value.
 */
@Injectable()
export class SchoolsService {
  constructor(
    @Inject(SchoolsRepository) private readonly repo: SchoolsRepository,
  ) {}

  async getCurrent(ctx: TenantCtx, schoolId: string): Promise<SchoolProfile> {
    const school = await this.repo.findSchool(ctx, schoolId);
    if (school === null) throw new AppError("NOT_FOUND");
    return toSchoolProfile(school);
  }

  async updateCurrent(
    ctx: TenantCtx,
    schoolId: string,
    input: UpdateSchoolInput,
  ): Promise<SchoolProfile> {
    const { version, ...data } = input;
    const updated = await this.repo.updateSchool(ctx, schoolId, version, data);
    if (updated === null) {
      const exists = await this.repo.findSchool(ctx, schoolId);
      if (exists === null) throw new AppError("NOT_FOUND");
      throw new AppError("CONFLICT");
    }
    return toSchoolProfile(updated);
  }

  async getSettings(ctx: TenantCtx, schoolId: string): Promise<SchoolSettings> {
    const settings = await this.repo.findSettings(ctx, schoolId);
    if (settings === null) throw new AppError("NOT_FOUND");
    return toSchoolSettings(settings);
  }

  async updateSettings(
    ctx: TenantCtx,
    schoolId: string,
    input: UpdateSchoolSettingsInput,
  ): Promise<SchoolSettings> {
    const { version, ...data } = input;
    const updated = await this.repo.updateSettings(
      ctx,
      schoolId,
      version,
      data,
    );
    if (updated === null) {
      const exists = await this.repo.findSettings(ctx, schoolId);
      if (exists === null) throw new AppError("NOT_FOUND");
      throw new AppError("CONFLICT");
    }
    return toSchoolSettings(updated);
  }
}
