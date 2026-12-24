import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from "@nestjs/common";
import {
  CorrectResultSchema,
  CreateExamSchema,
  CreateGradingScaleSchema,
  ExamListQuerySchema,
  ResultListQuerySchema,
  SaveMarksSchema,
  UpdateExamSchema,
  UpdateExamStatusSchema,
  UpdateGradingScaleSchema,
  type CreateExamInput,
  type CreateGradingScaleInput,
  type Exam,
  type ExamList,
  type ExamListQuery,
  type GradingScale,
  type GradingScaleList,
  type MarksGrid,
  type CorrectResultInput,
  type CorrectResultResponse,
  type ResultCorrectionList,
  type ResultList,
  type ResultListQuery,
  type SaveMarksInput,
  type SaveMarksResult,
  type UpdateExamInput,
  type UpdateExamStatusInput,
  type UpdateGradingScaleInput,
} from "@sms/contracts";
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
import { ExamsService, type ExamsCaller } from "./exams.service.js";

function callerOf(user: CurrentUserData): ExamsCaller {
  return { userId: requireUserId(user), role: user.role };
}

/**
 * Exams & results endpoints (P11-02..P11-06, AppFlow §5.8, US-050..US-052).
 * Exam management (CRUD, status, grading scales) needs `exams.manage`; marks
 * entry needs `marks.enter` (teacher scope enforced in the service); result
 * corrections need `results.correct`.
 */
@Controller()
export class ExamsController {
  constructor(@Inject(ExamsService) private readonly exams: ExamsService) {}

  // -------------------------------------------------------------------------
  // Grading scales (P11-02)
  // -------------------------------------------------------------------------

  @RequirePermission("exams.manage")
  @Get("grading-scales")
  listGradingScales(
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<GradingScaleList> {
    return this.exams.listGradingScales(tenantCtxOf(tenant, user));
  }

  @RequirePermission("exams.manage")
  @Post("grading-scales")
  createGradingScale(
    @Body({ schema: CreateGradingScaleSchema })
    body: CreateGradingScaleInput,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<GradingScale> {
    return this.exams.createGradingScale(
      tenantCtxOf(tenant, user),
      requireSchoolId(tenant.schoolId),
      callerOf(user),
      body,
    );
  }

  @RequirePermission("exams.manage")
  @Patch("grading-scales/:id")
  updateGradingScale(
    @Param("id") id: string,
    @Body({ schema: UpdateGradingScaleSchema })
    body: UpdateGradingScaleInput,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<GradingScale> {
    return this.exams.updateGradingScale(
      tenantCtxOf(tenant, user),
      requireSchoolId(tenant.schoolId),
      callerOf(user),
      requireUuid(id),
      body,
    );
  }

  // -------------------------------------------------------------------------
  // Exams (P11-02)
  // -------------------------------------------------------------------------

  @RequirePermission("exams.manage")
  @Get("exams")
  listExams(
    @Query({ schema: ExamListQuerySchema }) query: ExamListQuery,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<ExamList> {
    return this.exams.listExams(
      tenantCtxOf(tenant, user),
      requireSchoolId(tenant.schoolId),
      query,
    );
  }

  @RequirePermission("exams.manage")
  @Post("exams")
  createExam(
    @Body({ schema: CreateExamSchema }) body: CreateExamInput,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<Exam> {
    return this.exams.createExam(
      tenantCtxOf(tenant, user),
      requireSchoolId(tenant.schoolId),
      callerOf(user),
      body,
    );
  }

  @RequirePermission("exams.manage")
  @Get("exams/:id")
  getExam(
    @Param("id") id: string,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<Exam> {
    return this.exams.getExam(tenantCtxOf(tenant, user), requireUuid(id));
  }

  @RequirePermission("exams.manage")
  @Patch("exams/:id")
  updateExam(
    @Param("id") id: string,
    @Body({ schema: UpdateExamSchema }) body: UpdateExamInput,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<Exam> {
    return this.exams.updateExam(
      tenantCtxOf(tenant, user),
      requireSchoolId(tenant.schoolId),
      callerOf(user),
      requireUuid(id),
      body,
    );
  }

  @RequirePermission("exams.manage")
  @Post("exams/:id/status")
  @HttpCode(200)
  updateExamStatus(
    @Param("id") id: string,
    @Body({ schema: UpdateExamStatusSchema }) body: UpdateExamStatusInput,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<Exam> {
    return this.exams.updateExamStatus(
      tenantCtxOf(tenant, user),
      callerOf(user),
      requireUuid(id),
      body,
    );
  }

  // -------------------------------------------------------------------------
  // Marks entry (P11-03)
  // -------------------------------------------------------------------------

  @RequirePermission("marks.enter")
  @Get("exams/:id/marks")
  getMarksGrid(
    @Param("id") id: string,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<MarksGrid> {
    return this.exams.getMarksGrid(
      tenantCtxOf(tenant, user),
      callerOf(user),
      requireUuid(id),
    );
  }

  @RequirePermission("marks.enter")
  @Put("exams/:id/marks")
  saveMarks(
    @Param("id") id: string,
    @Body({ schema: SaveMarksSchema }) body: SaveMarksInput,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<SaveMarksResult> {
    return this.exams.saveMarks(
      tenantCtxOf(tenant, user),
      requireSchoolId(tenant.schoolId),
      callerOf(user),
      requireUuid(id),
      body,
    );
  }

  // -------------------------------------------------------------------------
  // Published-result corrections (P11-05)
  // -------------------------------------------------------------------------

  @RequirePermission("results.correct")
  @Post("exams/:id/results/:studentId/corrections")
  @HttpCode(200)
  correctResult(
    @Param("id") id: string,
    @Param("studentId") studentId: string,
    @Body({ schema: CorrectResultSchema }) body: CorrectResultInput,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<CorrectResultResponse> {
    return this.exams.correctResult(
      tenantCtxOf(tenant, user),
      requireSchoolId(tenant.schoolId),
      callerOf(user),
      requireUuid(id),
      requireUuid(studentId),
      body,
    );
  }

  // -------------------------------------------------------------------------
  // Results list (P11-06)
  // -------------------------------------------------------------------------

  @RequirePermission("marks.enter")
  @Get("results")
  listResults(
    @Query({ schema: ResultListQuerySchema }) query: ResultListQuery,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<ResultList> {
    return this.exams.listResults(
      tenantCtxOf(tenant, user),
      requireSchoolId(tenant.schoolId),
      callerOf(user),
      query,
    );
  }

  @RequirePermission("exams.manage")
  @Get("exams/:id/corrections")
  listCorrections(
    @Param("id") id: string,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<ResultCorrectionList> {
    return this.exams.listCorrections(
      tenantCtxOf(tenant, user),
      requireUuid(id),
    );
  }
}
