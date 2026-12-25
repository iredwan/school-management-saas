import { pipeline } from "node:stream/promises";
import type { Readable } from "node:stream";
import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Post,
  Query,
  Res,
} from "@nestjs/common";
import type { Response } from "express";
import {
  AttendanceReportQuerySchema,
  CreateReportExportSchema,
  FeeReportQuerySchema,
  ReportExportListQuerySchema,
  ResultReportQuerySchema,
  StudentReportQuerySchema,
  type AttendanceReport,
  type AttendanceReportQuery,
  type CreateReportExportInput,
  type FeeReport,
  type FeeReportQuery,
  type ReportExport,
  type ReportExportList,
  type ReportExportListQuery,
  type ResultReport,
  type ResultReportQuery,
  type StudentReport,
  type StudentReportQuery,
} from "@sms/contracts";
import {
  CurrentTenant,
  type CurrentTenantData,
} from "../../common/decorators/current-tenant.decorator.js";
import {
  CurrentUser,
  type CurrentUserData,
} from "../../common/decorators/current-user.decorator.js";
import { Idempotent } from "../../common/decorators/idempotent.decorator.js";
import { RawResponse } from "../../common/decorators/raw-response.decorator.js";
import { RequirePermission } from "../../common/decorators/require-permission.decorator.js";
import {
  requireSchoolId,
  requireUserId,
  requireUuid,
  tenantCtxOf,
} from "../../common/http/tenant-helpers.js";
import { ReportsService, type ReportsCaller } from "./reports.service.js";

function callerOf(user: CurrentUserData): ReportsCaller {
  return { userId: requireUserId(user), role: user.role };
}

/**
 * Reports & exports endpoints (P13-01/P13-02, US-062/US-063, AppFlow §5.10,
 * Business Spec §8 `GET /reports/*`, `POST /reports/exports`,
 * `GET /reports/exports`). Previews need `reports.view`; creating, listing and
 * downloading exports need `reports.export` and the create call requires an
 * `Idempotency-Key` header (WF-02). Export downloads stream through this
 * authorised endpoint — no direct or signed URL exists (ADR-013).
 */
@Controller("reports")
export class ReportsController {
  constructor(
    @Inject(ReportsService) private readonly reports: ReportsService,
  ) {}

  @RequirePermission("reports.view")
  @Get("students")
  students(
    @Query({ schema: StudentReportQuerySchema }) query: StudentReportQuery,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<StudentReport> {
    return this.reports.students(
      tenantCtxOf(tenant, user),
      requireSchoolId(tenant.schoolId),
      callerOf(user),
      query,
    );
  }

  @RequirePermission("reports.view")
  @Get("attendance")
  attendance(
    @Query({ schema: AttendanceReportQuerySchema })
    query: AttendanceReportQuery,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<AttendanceReport> {
    return this.reports.attendance(
      tenantCtxOf(tenant, user),
      requireSchoolId(tenant.schoolId),
      callerOf(user),
      query,
    );
  }

  @RequirePermission("reports.view")
  @Get("fees")
  fees(
    @Query({ schema: FeeReportQuerySchema }) query: FeeReportQuery,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<FeeReport> {
    return this.reports.fees(tenantCtxOf(tenant, user), callerOf(user), query);
  }

  @RequirePermission("reports.view")
  @Get("results")
  results(
    @Query({ schema: ResultReportQuerySchema }) query: ResultReportQuery,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<ResultReport> {
    return this.reports.results(
      tenantCtxOf(tenant, user),
      requireSchoolId(tenant.schoolId),
      callerOf(user),
      query,
    );
  }

  @RequirePermission("reports.export")
  @Get("exports")
  listExports(
    @Query({ schema: ReportExportListQuerySchema })
    query: ReportExportListQuery,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<ReportExportList> {
    return this.reports.listExports(
      tenantCtxOf(tenant, user),
      requireSchoolId(tenant.schoolId),
      query,
    );
  }

  @RequirePermission("reports.export")
  @Idempotent()
  @Post("exports")
  createExport(
    @Body({ schema: CreateReportExportSchema }) body: CreateReportExportInput,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<ReportExport> {
    return this.reports.createExport(
      tenantCtxOf(tenant, user),
      requireSchoolId(tenant.schoolId),
      requireUserId(user),
      callerOf(user),
      body,
    );
  }

  @RequirePermission("reports.export")
  @Get("exports/:id/download")
  @RawResponse()
  async downloadExport(
    @Param("id") id: string,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
    @Res() res: Response,
  ): Promise<void> {
    const file = await this.reports.downloadExport(
      tenantCtxOf(tenant, user),
      requireSchoolId(tenant.schoolId),
      requireUuid(id),
    );
    const asciiName = file.fileName
      .replace(/[^\x20-\x7e]/g, "_")
      .replace(/["\\]/g, "_")
      .slice(0, 120);
    res.setHeader("Content-Type", file.mimeType);
    res.setHeader("Content-Length", String(file.bytes));
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
    );
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
    try {
      await pipeline(file.stream as Readable, res);
    } catch {
      if (!res.writableEnded) res.end();
    }
  }
}
