import { Inject, Injectable } from "@nestjs/common";
import type { PromotionRequestInput } from "@sms/contracts";
import { PrismaService } from "../../database/prisma.service.js";
import type { TenantCtx } from "../../database/tenant-context.js";
import type { Prisma } from "../../generated/prisma/client.js";

export type PlannedOutcome = "promoted" | "repeated" | "skipped" | "error";

export interface PlannedItem {
  readonly studentId: string;
  readonly studentCode: string;
  readonly fullName: string;
  readonly fromEnrollmentId: string;
  readonly currentRollNo: number | null;
  readonly outcome: PlannedOutcome;
  readonly message: string | null;
  readonly toClassId: string | null;
  readonly toSectionId: string | null;
  readonly toRollNo: number | null;
}

export interface PromotionPlan {
  readonly items: PlannedItem[];
  readonly counts: {
    readonly promoted: number;
    readonly repeated: number;
    readonly skipped: number;
    readonly error: number;
  };
}

export interface ExecutedItem extends PlannedItem {
  readonly toEnrollmentId: string | null;
}

export interface PromotionExecution {
  readonly runId: string;
  readonly executedAt: string;
  readonly items: ExecutedItem[];
  readonly counts: PromotionPlan["counts"];
}

type Tx = Prisma.TransactionClient;

/**
 * Repository for the year-end promotion (P8-07, 05_Schema §3.5, US-024).
 *
 * The whole plan is computed inside the SAME transaction that executes it, so
 * a concurrent enrollment cannot make the preview and the write disagree. Any
 * failure rolls every student change back (no partial promotion).
 */
@Injectable()
export class PromotionsRepository {
  constructor(@Inject(PrismaService) private readonly db: PrismaService) {}

  findAcademicYear(ctx: TenantCtx, id: string): Promise<{ id: string } | null> {
    return this.db
      .forTenant(ctx)
      .academicYear.findUnique({ where: { id }, select: { id: true } });
  }

  findClass(ctx: TenantCtx, id: string): Promise<{ id: string } | null> {
    return this.db
      .forTenant(ctx)
      .class.findUnique({ where: { id }, select: { id: true } });
  }

  findSection(
    ctx: TenantCtx,
    id: string,
  ): Promise<{ id: string; classId: string; capacity: number | null } | null> {
    return this.db.forTenant(ctx).section.findUnique({
      where: { id },
      select: { id: true, classId: true, capacity: true },
    });
  }

  async preview(
    ctx: TenantCtx,
    input: PromotionRequestInput,
  ): Promise<PromotionPlan> {
    const decisions = this.decisionMap(input);
    return this.db.tenantTransaction(ctx, async (tx) =>
      this.plan(tx, input, decisions),
    );
  }

  private decisionMap(input: PromotionRequestInput): Map<string, boolean> {
    const map = new Map<string, boolean>();
    for (const decision of input.decisions ?? []) {
      map.set(decision.studentId, decision.repeat);
    }
    return map;
  }

  private async plan(
    tx: Tx,
    input: PromotionRequestInput,
    decisions: ReadonlyMap<string, boolean>,
  ): Promise<PromotionPlan> {
    const fromEnrollments = await tx.studentEnrollment.findMany({
      where: {
        academicYearId: input.fromAcademicYearId,
        classId: input.fromClassId,
        ...(input.fromSectionId === undefined
          ? {}
          : { sectionId: input.fromSectionId }),
        status: "active",
      },
      include: {
        student: {
          select: { id: true, fullName: true, studentCode: true },
        },
      },
      orderBy: [{ createdAt: "asc" }],
    });

    const targetEnrollments = await tx.studentEnrollment.findMany({
      where: { academicYearId: input.toAcademicYearId, status: "active" },
      select: { studentId: true, classId: true, sectionId: true, rollNo: true },
    });
    const alreadyEnrolled = new Set(
      targetEnrollments.map((row) => row.studentId),
    );

    const rollKey = (classId: string, sectionId: string | null): string =>
      sectionId === null ? `c:${classId}` : `s:${sectionId}`;
    const maxRoll = new Map<string, number>();
    const sectionOccupancy = new Map<string, number>();
    for (const row of targetEnrollments) {
      const key = rollKey(row.classId, row.sectionId);
      if (row.rollNo !== null) {
        maxRoll.set(key, Math.max(maxRoll.get(key) ?? 0, row.rollNo));
      }
      if (row.sectionId !== null) {
        sectionOccupancy.set(
          row.sectionId,
          (sectionOccupancy.get(row.sectionId) ?? 0) + 1,
        );
      }
    }

    let toCapacity: number | null = null;
    if (input.toSectionId !== undefined) {
      const section = await tx.section.findUnique({
        where: { id: input.toSectionId },
        select: { capacity: true },
      });
      toCapacity = section?.capacity ?? null;
    }

    const items: PlannedItem[] = [];
    for (const enrollment of fromEnrollments) {
      const studentId = enrollment.studentId;
      const repeat = decisions.get(studentId) === true;
      const targetClassId = repeat ? input.fromClassId : input.toClassId;
      const targetSectionId = repeat
        ? (input.fromSectionId ?? null)
        : (input.toSectionId ?? null);
      const base = {
        studentId,
        studentCode: enrollment.student.studentCode,
        fullName: enrollment.student.fullName,
        fromEnrollmentId: enrollment.id,
        currentRollNo: enrollment.rollNo,
      };

      if (alreadyEnrolled.has(studentId)) {
        items.push({
          ...base,
          outcome: "skipped",
          message: "Already has an active enrollment in the target year.",
          toClassId: null,
          toSectionId: null,
          toRollNo: null,
        });
        continue;
      }

      if (
        !repeat &&
        input.toSectionId !== undefined &&
        toCapacity !== null &&
        (sectionOccupancy.get(input.toSectionId) ?? 0) >= toCapacity
      ) {
        items.push({
          ...base,
          outcome: "skipped",
          message: "The target section is full.",
          toClassId: targetClassId,
          toSectionId: targetSectionId,
          toRollNo: null,
        });
        continue;
      }

      const key = rollKey(targetClassId, targetSectionId);
      const nextRoll = (maxRoll.get(key) ?? 0) + 1;
      maxRoll.set(key, nextRoll);
      if (targetSectionId !== null) {
        sectionOccupancy.set(
          targetSectionId,
          (sectionOccupancy.get(targetSectionId) ?? 0) + 1,
        );
      }
      items.push({
        ...base,
        outcome: repeat ? "repeated" : "promoted",
        message: repeat ? "Repeating the same class." : null,
        toClassId: targetClassId,
        toSectionId: targetSectionId,
        toRollNo: nextRoll,
      });
    }

    return { items, counts: this.count(items) };
  }

  private count(items: readonly PlannedItem[]): PromotionPlan["counts"] {
    return {
      promoted: items.filter((item) => item.outcome === "promoted").length,
      repeated: items.filter((item) => item.outcome === "repeated").length,
      skipped: items.filter((item) => item.outcome === "skipped").length,
      error: items.filter((item) => item.outcome === "error").length,
    };
  }

  /**
   * Executes the promotion in ONE transaction. Previous enrollments keep their
   * rows (status becomes `promoted`/`repeated`, never overwritten), the new
   * year's enrollment points back via `promoted_from_enrollment_id`, and a
   * `promotion_runs` + `promotion_run_items` history is written.
   */
  async execute(
    ctx: TenantCtx,
    schoolId: string,
    userId: string,
    input: PromotionRequestInput,
    idempotencyKey: string | null,
  ): Promise<PromotionExecution> {
    const decisions = this.decisionMap(input);
    return this.db.tenantTransaction(ctx, async (tx) => {
      const plan = await this.plan(tx, input, decisions);
      const executedAt = new Date();
      const targetYear = await tx.academicYear.findUnique({
        where: { id: input.toAcademicYearId },
        select: { startsOn: true },
      });
      const run = await tx.promotionRun.create({
        data: {
          schoolId,
          fromAcademicYearId: input.fromAcademicYearId,
          toAcademicYearId: input.toAcademicYearId,
          fromClassId: input.fromClassId,
          toClassId: input.toClassId,
          ...(input.fromSectionId === undefined
            ? {}
            : { fromSectionId: input.fromSectionId }),
          ...(input.toSectionId === undefined
            ? {}
            : { toSectionId: input.toSectionId }),
          status: "executed",
          ...(idempotencyKey === null ? {} : { idempotencyKey }),
          createdById: userId,
          executedAt,
          counts: plan.counts,
        },
      });

      const items: ExecutedItem[] = [];
      for (const item of plan.items) {
        let toEnrollmentId: string | null = null;
        if (
          (item.outcome === "promoted" || item.outcome === "repeated") &&
          item.toClassId !== null
        ) {
          const created = await tx.studentEnrollment.create({
            data: {
              schoolId,
              studentId: item.studentId,
              academicYearId: input.toAcademicYearId,
              classId: item.toClassId,
              ...(item.toSectionId === null
                ? {}
                : { sectionId: item.toSectionId }),
              ...(item.toRollNo === null ? {} : { rollNo: item.toRollNo }),
              status: "active",
              ...(targetYear === null
                ? {}
                : { startedOn: targetYear.startsOn }),
              promotedFromEnrollmentId: item.fromEnrollmentId,
            },
          });
          toEnrollmentId = created.id;
          await tx.studentEnrollment.update({
            where: { id: item.fromEnrollmentId },
            data: {
              status: item.outcome === "repeated" ? "repeated" : "promoted",
              version: { increment: 1 },
            },
          });
        }
        await tx.promotionRunItem.create({
          data: {
            schoolId,
            runId: run.id,
            studentId: item.studentId,
            fromEnrollmentId: item.fromEnrollmentId,
            ...(toEnrollmentId === null ? {} : { toEnrollmentId }),
            outcome: item.outcome,
            ...(item.message === null ? {} : { message: item.message }),
          },
        });
        items.push({ ...item, toEnrollmentId });
      }

      return {
        runId: run.id,
        executedAt: executedAt.toISOString(),
        counts: plan.counts,
        items,
      };
    });
  }
}
