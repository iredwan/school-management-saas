import { Inject, Injectable } from "@nestjs/common";
import type { School, SchoolSetting } from "../../generated/prisma/client.js";
import { PrismaService } from "../../database/prisma.service.js";
import type { TenantCtx } from "../../database/tenant-context.js";

/**
 * Repository for the current school and its settings (P5-01). Every call goes
 * through the tenant-scoped client (RLS) with the school id derived from the
 * session — never from request input (S-03).
 */
@Injectable()
export class SchoolsRepository {
  constructor(@Inject(PrismaService) private readonly db: PrismaService) {}

  findSchool(ctx: TenantCtx, schoolId: string): Promise<School | null> {
    return this.db
      .forTenant(ctx)
      .school.findUnique({ where: { id: schoolId } });
  }

  findSettings(
    ctx: TenantCtx,
    schoolId: string,
  ): Promise<SchoolSetting | null> {
    return this.db
      .forTenant(ctx)
      .schoolSetting.findUnique({ where: { schoolId } });
  }

  /**
   * Optimistic update of the school (TRD §3.5): the UPDATE only matches the
   * expected `version`; 0 rows means someone else saved first (409).
   */
  async updateSchool(
    ctx: TenantCtx,
    schoolId: string,
    version: number,
    data: {
      readonly name?: string;
      readonly timezone?: string;
      readonly locale?: string;
      readonly currency?: string;
    },
  ): Promise<School | null> {
    return this.db.tenantTransaction(ctx, async (tx) => {
      const result = await tx.school.updateMany({
        where: { id: schoolId, version },
        data: { ...data, version: { increment: 1 } },
      });
      if (result.count !== 1) return null;
      return tx.school.findUnique({ where: { id: schoolId } });
    });
  }

  /** Optimistic update of the school settings (same pattern). */
  async updateSettings(
    ctx: TenantCtx,
    schoolId: string,
    version: number,
    data: {
      readonly attendanceEditWindowHours?: number;
      readonly allowPaymentSelfVerify?: boolean;
      readonly studentCodeFormat?: string;
      readonly cancelledSessionsCountInPercentage?: boolean;
    },
  ): Promise<SchoolSetting | null> {
    return this.db.tenantTransaction(ctx, async (tx) => {
      const result = await tx.schoolSetting.updateMany({
        where: { schoolId, version },
        data: { ...data, version: { increment: 1 } },
      });
      if (result.count !== 1) return null;
      return tx.schoolSetting.findUnique({ where: { schoolId } });
    });
  }
}
