import { Inject, Injectable } from "@nestjs/common";
import type {
  PromotionExecuteResult,
  PromotionPreview,
  PromotionRequestInput,
} from "@sms/contracts";
import { uniqueIndex } from "../../common/database/prisma-errors.js";
import { conflict, validation } from "../../common/http/tenant-helpers.js";
import type { TenantCtx } from "../../database/tenant-context.js";
import { PromotionsRepository } from "./promotions.repository.js";

/**
 * Year-end promotion service (P8-07, US-024, AppFlow §5.4).
 *
 * Preview is read-only; execute runs in one transaction, is guarded by
 * `@Idempotent()` (Idempotency-Key required) and keeps the enrollment history
 * (old rows become `promoted`/`repeated`, new rows point back to them).
 */
@Injectable()
export class PromotionsService {
  constructor(
    @Inject(PromotionsRepository)
    private readonly repo: PromotionsRepository,
  ) {}

  private async validate(
    ctx: TenantCtx,
    input: PromotionRequestInput,
  ): Promise<void> {
    const [fromYear, toYear, fromClass, toClass, fromSection, toSection] =
      await Promise.all([
        this.repo.findAcademicYear(ctx, input.fromAcademicYearId),
        this.repo.findAcademicYear(ctx, input.toAcademicYearId),
        this.repo.findClass(ctx, input.fromClassId),
        this.repo.findClass(ctx, input.toClassId),
        input.fromSectionId === undefined
          ? Promise.resolve(null)
          : this.repo.findSection(ctx, input.fromSectionId),
        input.toSectionId === undefined
          ? Promise.resolve(null)
          : this.repo.findSection(ctx, input.toSectionId),
      ]);
    const fieldErrors: Record<string, string> = {};
    if (fromYear === null)
      fieldErrors.fromAcademicYearId = "Choose a valid year.";
    if (toYear === null) fieldErrors.toAcademicYearId = "Choose a valid year.";
    if (fromClass === null) fieldErrors.fromClassId = "Choose a valid class.";
    if (toClass === null) fieldErrors.toClassId = "Choose a valid class.";
    if (input.fromSectionId !== undefined) {
      if (fromSection === null)
        fieldErrors.fromSectionId = "Choose a valid section.";
      else if (fromSection.classId !== input.fromClassId) {
        fieldErrors.fromSectionId = "The section belongs to another class.";
      }
    }
    if (input.toSectionId !== undefined) {
      if (toSection === null)
        fieldErrors.toSectionId = "Choose a valid section.";
      else if (toSection.classId !== input.toClassId) {
        fieldErrors.toSectionId = "The section belongs to another class.";
      }
    }
    if (input.fromAcademicYearId === input.toAcademicYearId) {
      fieldErrors.toAcademicYearId = "Choose a different target year.";
    }
    if (Object.keys(fieldErrors).length > 0) throw validation(fieldErrors);
  }

  async preview(
    ctx: TenantCtx,
    input: PromotionRequestInput,
  ): Promise<PromotionPreview> {
    await this.validate(ctx, input);
    const plan = await this.repo.preview(ctx, input);
    return {
      items: plan.items.map((item) => ({
        studentId: item.studentId,
        studentCode: item.studentCode,
        fullName: item.fullName,
        fromEnrollmentId: item.fromEnrollmentId,
        currentRollNo: item.currentRollNo,
        outcome: item.outcome,
        message: item.message,
        toEnrollmentTargetId: item.toClassId,
        toClassId: item.toClassId,
        toSectionId: item.toSectionId,
        toRollNo: item.toRollNo,
      })),
      counts: plan.counts,
    };
  }

  async execute(
    ctx: TenantCtx,
    schoolId: string,
    userId: string,
    input: PromotionRequestInput,
    idempotencyKey: string | null,
  ): Promise<PromotionExecuteResult> {
    await this.validate(ctx, input);
    try {
      const result = await this.repo.execute(
        ctx,
        schoolId,
        userId,
        input,
        idempotencyKey,
      );
      return {
        runId: result.runId,
        executedAt: result.executedAt,
        counts: result.counts,
        items: result.items.map((item) => ({
          studentId: item.studentId,
          studentCode: item.studentCode,
          fullName: item.fullName,
          outcome: item.outcome,
          message: item.message,
          fromEnrollmentId: item.fromEnrollmentId,
          toEnrollmentId: item.toEnrollmentId,
        })),
      };
    } catch (error) {
      const index = uniqueIndex(error);
      if (index !== null && index.includes("student_enrollments")) {
        throw conflict(
          "A student already has an active enrollment in the target year. Re-run the preview.",
        );
      }
      if (index !== null && index.includes("promotion_runs")) {
        throw conflict("This promotion was already executed.");
      }
      throw error;
    }
  }
}
