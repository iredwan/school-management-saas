import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Put,
  Query,
} from "@nestjs/common";
import {
  AttendanceSessionListQuerySchema,
  AttendanceSummaryQuerySchema,
  BulkUpsertRecordsSchema,
  OpenAttendanceSessionSchema,
  ReopenAttendanceSessionSchema,
  type AttendanceSessionDetail,
  type AttendanceSessionList,
  type AttendanceSessionListQuery,
  type AttendanceSummary,
  type AttendanceSummaryQuery,
  type BulkUpsertRecordsInput,
  type OpenAttendanceSessionInput,
  type ReopenAttendanceSessionInput,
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
import {
  AttendanceService,
  type AttendanceCaller,
} from "./attendance.service.js";

function callerOf(user: CurrentUserData): AttendanceCaller {
  return { userId: requireUserId(user), role: user.role };
}

/**
 * Attendance endpoints (P9-02, US-030/US-031, 05_Schema §3.6). Reading needs
 * `attendance.read`; taking/editing needs `attendance.write`; finalizing
 * needs `attendance.finalize`. A teacher only reaches their assigned scope.
 */
@Controller("attendance")
export class AttendanceController {
  constructor(
    @Inject(AttendanceService) private readonly attendance: AttendanceService,
  ) {}

  /** Create-or-open a session for a slot (never creates a second one). */
  @RequirePermission("attendance.write")
  @Post("sessions")
  @HttpCode(200)
  openSession(
    @Body({ schema: OpenAttendanceSessionSchema })
    body: OpenAttendanceSessionInput,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<AttendanceSessionDetail> {
    return this.attendance.openSession(
      tenantCtxOf(tenant, user),
      requireSchoolId(tenant.schoolId),
      callerOf(user),
      body,
    );
  }

  @RequirePermission("attendance.read")
  @Get("sessions")
  listSessions(
    @Query({ schema: AttendanceSessionListQuerySchema })
    query: AttendanceSessionListQuery,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<AttendanceSessionList> {
    return this.attendance.listSessions(
      tenantCtxOf(tenant, user),
      requireSchoolId(tenant.schoolId),
      callerOf(user),
      query,
    );
  }

  @RequirePermission("attendance.read")
  @Get("sessions/:id")
  getSession(
    @Param("id") id: string,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<AttendanceSessionDetail> {
    return this.attendance.getSession(
      tenantCtxOf(tenant, user),
      requireSchoolId(tenant.schoolId),
      callerOf(user),
      requireUuid(id),
    );
  }

  @RequirePermission("attendance.write")
  @Put("sessions/:id/records")
  putRecords(
    @Param("id") id: string,
    @Body({ schema: BulkUpsertRecordsSchema }) body: BulkUpsertRecordsInput,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<AttendanceSessionDetail> {
    return this.attendance.putRecords(
      tenantCtxOf(tenant, user),
      requireSchoolId(tenant.schoolId),
      callerOf(user),
      requireUuid(id),
      body,
    );
  }

  @RequirePermission("attendance.finalize")
  @Post("sessions/:id/finalize")
  @HttpCode(200)
  @Audit({ action: "attendance.session_finalized", targetType: "attendance_session" })
  finalizeSession(
    @Param("id") id: string,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<AttendanceSessionDetail> {
    return this.attendance.finalizeSession(
      tenantCtxOf(tenant, user),
      requireSchoolId(tenant.schoolId),
      callerOf(user),
      requireUuid(id),
    );
  }

  @RequirePermission("attendance.finalize")
  @Post("sessions/:id/reopen")
  @HttpCode(200)
  @Audit({ action: "attendance.session_reopened", targetType: "attendance_session" })
  reopenSession(
    @Param("id") id: string,
    @Body({ schema: ReopenAttendanceSessionSchema })
    body: ReopenAttendanceSessionInput,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<AttendanceSessionDetail> {
    return this.attendance.reopenSession(
      tenantCtxOf(tenant, user),
      requireSchoolId(tenant.schoolId),
      callerOf(user),
      requireUuid(id),
      body,
    );
  }

  @RequirePermission("attendance.read")
  @Get("summary")
  summary(
    @Query({ schema: AttendanceSummaryQuerySchema })
    query: AttendanceSummaryQuery,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<AttendanceSummary> {
    return this.attendance.summary(
      tenantCtxOf(tenant, user),
      requireSchoolId(tenant.schoolId),
      callerOf(user),
      query,
    );
  }
}
