import { Inject, Injectable } from "@nestjs/common";
import type {
  CreateFeeStructureInput,
  CreateFeeTypeInput,
  CreateInvoiceInput,
  FeeStructure,
  FeeStructureList,
  FeeStructureListQuery,
  FeeType,
  FeeTypeList,
  FeeTypeListQuery,
  GenerateInvoicesInput,
  GenerateInvoicesPreview,
  GenerateInvoicesResult,
  Invoice,
  InvoiceList,
  InvoiceListQuery,
  InvoiceSummary,
  Payment,
  PaymentList,
  PaymentListQuery,
  RecordPaymentInput,
  RejectPaymentInput,
  UpdateFeeStructureInput,
  UpdateFeeTypeInput,
  UpdateInvoiceInput,
  VerifyPaymentInput,
  VoidInvoiceInput,
  VoidPaymentInput,
} from "@sms/contracts";
import { AuditService } from "../../common/audit/audit.service.js";
import { AppError } from "../../common/errors/app-error.js";
import {
  conflict,
  dateOnly,
  toDate,
  validation,
} from "../../common/http/tenant-helpers.js";
import { buildPageResult } from "../../common/pagination/pagination.js";
import type { TenantCtx } from "../../database/tenant-context.js";
import {
  FeesRepository,
  type FeeStructureRow,
  type InvoiceRow,
  type PaymentRow,
} from "./fees.repository.js";
import { formatMoney, normalizeMoney, parseMoney } from "./money.js";

export interface FinanceCaller {
  readonly userId: string;
}

function toFeeType(row: {
  id: string;
  name: string;
  code: string;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}): FeeType {
  return {
    id: row.id,
    name: row.name,
    code: row.code,
    isActive: row.isActive,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toFeeStructure(row: FeeStructureRow): FeeStructure {
  return {
    id: row.id,
    academicYearId: row.academicYearId,
    academicYearName: row.academicYear.name,
    classId: row.classId,
    className: row.class?.name ?? null,
    feeTypeId: row.feeTypeId,
    feeTypeName: row.feeType.name,
    amount: normalizeMoney(row.amount.toString()),
    frequency: row.frequency,
    dueDay: row.dueDay,
    isActive: row.isActive,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
  };
}

function toInvoice(
  row: InvoiceRow,
  balance: { payable: string; paid: string; outstanding: string } | undefined,
): Invoice {
  const amountDue = normalizeMoney(row.amountDue.toString());
  const discount = normalizeMoney(row.discount.toString());
  const computedPayable = formatMoney(
    parseMoney(amountDue) - parseMoney(discount),
  );
  const payable =
    balance?.payable !== undefined
      ? normalizeMoney(balance.payable)
      : computedPayable;
  const paid =
    balance?.paid !== undefined ? normalizeMoney(balance.paid) : "0.00";
  const outstanding =
    balance?.outstanding !== undefined
      ? normalizeMoney(balance.outstanding)
      : row.status === "void"
        ? "0.00"
        : computedPayable;
  return {
    id: row.id,
    invoiceNo: row.invoiceNo,
    studentId: row.studentId,
    studentCode: row.student.studentCode,
    studentName: row.student.fullName,
    enrollmentId: row.enrollmentId,
    academicYearId: row.academicYearId,
    academicYearName: row.academicYear.name,
    classId: row.enrollment.classId,
    className: row.enrollment.class.name,
    sectionId: row.enrollment.sectionId,
    sectionName: row.enrollment.section?.name ?? null,
    feeTypeId: row.feeTypeId,
    feeTypeName: row.feeType.name,
    feeStructureId: row.feeStructureId,
    description: row.description,
    amountDue,
    discount,
    waiverReason: row.waiverReason,
    dueDate: dateOnly(row.dueDate),
    status: row.status,
    payable,
    paid,
    outstanding,
    voidedAt: row.voidedAt === null ? null : row.voidedAt.toISOString(),
    voidReason: row.voidReason,
    createdByName: row.createdBy.name,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
  };
}

function toPayment(row: PaymentRow, unallocated: string): Payment {
  return {
    id: row.id,
    receiptNo: row.receiptNo,
    studentId: row.studentId,
    studentCode: row.student.studentCode,
    studentName: row.student.fullName,
    amount: normalizeMoney(row.amount.toString()),
    method: row.method,
    reference: row.reference,
    paidOn: dateOnly(row.paidOn),
    status: row.status,
    recordedById: row.recordedById,
    recordedByName: row.recordedBy.name,
    verifiedById: row.verifiedById,
    verifiedByName: row.verifiedBy?.name ?? null,
    verifiedAt: row.verifiedAt === null ? null : row.verifiedAt.toISOString(),
    selfVerifyOverride: row.selfVerifyOverride,
    rejectedReason: row.rejectedReason,
    voidReason: row.voidReason,
    voidedAt: row.voidedAt === null ? null : row.voidedAt.toISOString(),
    unallocated: normalizeMoney(unallocated),
    allocations: row.allocations.map((allocation) => ({
      id: allocation.id,
      invoiceId: allocation.invoiceId,
      invoiceNo: allocation.invoice.invoiceNo,
      amount: normalizeMoney(allocation.amount.toString()),
      reversedAt:
        allocation.reversedAt === null
          ? null
          : allocation.reversedAt.toISOString(),
    })),
    version: row.version,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * Fees & payments service (P10-02..P10-06, US-040..US-044).
 *
 * - numbering via `app.next_number` inside the tenant transaction (P10-03);
 * - generation is idempotent by the generated-invoice partial unique and the
 *   Idempotency-Key interceptor (P10-02);
 * - payment verification enforces recorder ≠ verifier unless the school
 *   setting allows the override (D-6, S-13), allocates inside a row-locked
 *   transaction and recomputes invoice status from the balances view;
 * - every finance mutation is audited (P10-06).
 */
@Injectable()
export class FeesService {
  constructor(
    @Inject(FeesRepository) private readonly repo: FeesRepository,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  // -------------------------------------------------------------------------
  // Fee types
  // -------------------------------------------------------------------------

  async listFeeTypes(
    ctx: TenantCtx,
    schoolId: string,
    query: FeeTypeListQuery,
  ): Promise<FeeTypeList> {
    const { rows, total } = await this.repo.listFeeTypes(ctx, schoolId, query);
    return buildPageResult(rows.map(toFeeType), total, query);
  }

  async createFeeType(
    ctx: TenantCtx,
    schoolId: string,
    caller: FinanceCaller,
    input: CreateFeeTypeInput,
  ): Promise<FeeType> {
    try {
      const created = await this.repo.createFeeType(ctx, {
        schoolId,
        name: input.name,
        code: input.code,
        isActive: input.isActive ?? true,
      });
      await this.audit.record({
        action: "fee_type.created",
        targetType: "fee_type",
        targetId: created.id,
        summary: { code: created.code },
      });
      return toFeeType(created);
    } catch (error) {
      throw this.mapUnique(error, "code", "This fee type code already exists.");
    }
  }

  async updateFeeType(
    ctx: TenantCtx,
    caller: FinanceCaller,
    id: string,
    input: UpdateFeeTypeInput,
  ): Promise<FeeType> {
    const existing = await this.repo.findFeeType(ctx, id);
    if (existing === null) throw new AppError("NOT_FOUND");
    try {
      const updated = await this.repo.updateFeeType(ctx, id, {
        ...(input.name === undefined ? {} : { name: input.name }),
        ...(input.code === undefined ? {} : { code: input.code }),
        ...(input.isActive === undefined ? {} : { isActive: input.isActive }),
      });
      await this.audit.record({
        action: "fee_type.updated",
        targetType: "fee_type",
        targetId: id,
        summary: { isActive: updated.isActive },
      });
      return toFeeType(updated);
    } catch (error) {
      throw this.mapUnique(error, "code", "This fee type code already exists.");
    }
  }

  // -------------------------------------------------------------------------
  // Fee structures
  // -------------------------------------------------------------------------

  async listFeeStructures(
    ctx: TenantCtx,
    schoolId: string,
    query: FeeStructureListQuery,
  ): Promise<FeeStructureList> {
    const { rows, total } = await this.repo.listFeeStructures(
      ctx,
      schoolId,
      query,
    );
    return buildPageResult(rows.map(toFeeStructure), total, query);
  }

  async createFeeStructure(
    ctx: TenantCtx,
    schoolId: string,
    caller: FinanceCaller,
    input: CreateFeeStructureInput,
  ): Promise<FeeStructure> {
    const [year, feeType, klass] = await Promise.all([
      this.repo.findAcademicYear(ctx, input.academicYearId),
      this.repo.findFeeType(ctx, input.feeTypeId),
      input.classId === undefined || input.classId === null
        ? Promise.resolve(null)
        : this.repo.findClass(ctx, input.classId),
    ]);
    const fieldErrors: Record<string, string> = {};
    if (year === null)
      fieldErrors.academicYearId = "Choose a valid academic year.";
    if (feeType === null) fieldErrors.feeTypeId = "Choose a valid fee type.";
    if (
      input.classId !== undefined &&
      input.classId !== null &&
      klass === null
    ) {
      fieldErrors.classId = "Choose a valid class.";
    }
    if (Object.keys(fieldErrors).length > 0) throw validation(fieldErrors);
    try {
      const created = await this.repo.createFeeStructure(ctx, {
        schoolId,
        academicYearId: input.academicYearId,
        classId: input.classId ?? null,
        feeTypeId: input.feeTypeId,
        amount: normalizeMoney(input.amount),
        frequency: input.frequency,
        dueDay: input.dueDay ?? null,
        isActive: input.isActive ?? true,
      });
      await this.audit.record({
        action: "fee_structure.created",
        targetType: "fee_structure",
        targetId: created.id,
        summary: {
          feeTypeId: created.feeTypeId,
          academicYearId: created.academicYearId,
        },
      });
      return toFeeStructure(created);
    } catch (error) {
      throw this.mapUnique(
        error,
        "feeTypeId",
        "A fee structure for this year, class, fee type and frequency already exists.",
      );
    }
  }

  async updateFeeStructure(
    ctx: TenantCtx,
    caller: FinanceCaller,
    id: string,
    input: UpdateFeeStructureInput,
  ): Promise<FeeStructure> {
    const existing = await this.repo.findFeeStructure(ctx, id);
    if (existing === null) throw new AppError("NOT_FOUND");
    const updated = await this.repo.updateFeeStructure(ctx, id, input.version, {
      ...(input.amount === undefined
        ? {}
        : { amount: normalizeMoney(input.amount) }),
      ...(input.dueDay === undefined ? {} : { dueDay: input.dueDay }),
      ...(input.isActive === undefined ? {} : { isActive: input.isActive }),
    });
    if (updated === null)
      throw conflict("This fee structure was changed by someone else. Reload.");
    await this.audit.record({
      action: "fee_structure.updated",
      targetType: "fee_structure",
      targetId: id,
      summary: { version: updated.version, isActive: updated.isActive },
    });
    return toFeeStructure(updated);
  }

  // -------------------------------------------------------------------------
  // Invoices
  // -------------------------------------------------------------------------

  private async detailInvoice(ctx: TenantCtx, id: string): Promise<Invoice> {
    const row = await this.repo.findInvoice(ctx, id);
    if (row === null) throw new AppError("NOT_FOUND");
    const balances = await this.repo.invoiceBalances(ctx, [id]);
    return toInvoice(row, balances.get(id));
  }

  async createInvoice(
    ctx: TenantCtx,
    schoolId: string,
    caller: FinanceCaller,
    input: CreateInvoiceInput,
  ): Promise<Invoice> {
    const [student, feeType, structure] = await Promise.all([
      this.repo.findStudent(ctx, input.studentId),
      this.repo.findFeeType(ctx, input.feeTypeId),
      input.feeStructureId === undefined || input.feeStructureId === null
        ? Promise.resolve(null)
        : this.repo.findFeeStructure(ctx, input.feeStructureId),
    ]);
    const fieldErrors: Record<string, string> = {};
    if (student === null) fieldErrors.studentId = "Choose a valid student.";
    if (feeType === null) fieldErrors.feeTypeId = "Choose a valid fee type.";
    if (
      input.feeStructureId !== undefined &&
      input.feeStructureId !== null &&
      structure === null
    ) {
      fieldErrors.feeStructureId = "Choose a valid fee structure.";
    }
    if (structure !== null && structure.feeTypeId !== input.feeTypeId) {
      fieldErrors.feeStructureId =
        "The fee structure belongs to another fee type.";
    }
    const enrollment = await this.repo.findEnrollmentForStudent(ctx, {
      studentId: input.studentId,
      ...(input.enrollmentId === undefined
        ? {}
        : { enrollmentId: input.enrollmentId }),
      ...(input.academicYearId === undefined
        ? {}
        : { academicYearId: input.academicYearId }),
    });
    if (enrollment === null) {
      fieldErrors.enrollmentId =
        "The student has no active enrollment for the selected year.";
    } else if (
      input.academicYearId !== undefined &&
      enrollment.academicYearId !== input.academicYearId
    ) {
      fieldErrors.academicYearId = "The enrollment belongs to another year.";
    }
    if (Object.keys(fieldErrors).length > 0) throw validation(fieldErrors);

    const amountDue = normalizeMoney(input.amountDue);
    const discount = normalizeMoney(input.discount ?? "0");
    if (parseMoney(amountDue) <= 0n) {
      throw validation({
        amountDue: "The amount due must be greater than zero.",
      });
    }
    const created = await this.repo.createInvoice(
      ctx,
      schoolId,
      input.dueDate.slice(0, 4),
      {
        schoolId,
        studentId: input.studentId,
        enrollmentId: enrollment!.id,
        academicYearId: enrollment!.academicYearId,
        feeTypeId: input.feeTypeId,
        feeStructureId: input.feeStructureId ?? null,
        description: input.description ?? null,
        amountDue,
        discount,
        waiverReason: input.waiverReason ?? null,
        dueDate: toDate(input.dueDate),
        createdById: caller.userId,
      },
    );
    await this.audit.record({
      action: "invoice.created",
      targetType: "student_invoice",
      targetId: created.id,
      summary: {
        studentId: created.studentId,
        feeTypeId: created.feeTypeId,
        feeStructureId: created.feeStructureId,
      },
    });
    return this.detailInvoice(ctx, created.id);
  }

  async updateInvoice(
    ctx: TenantCtx,
    caller: FinanceCaller,
    id: string,
    input: UpdateInvoiceInput,
  ): Promise<Invoice> {
    const existing = await this.repo.findInvoice(ctx, id);
    if (existing === null) throw new AppError("NOT_FOUND");
    if (existing.status === "void") {
      throw conflict("A void invoice cannot be edited.");
    }
    const amountDue =
      input.amountDue === undefined
        ? normalizeMoney(existing.amountDue.toString())
        : normalizeMoney(input.amountDue);
    const discount =
      input.discount === undefined
        ? normalizeMoney(existing.discount.toString())
        : normalizeMoney(input.discount);
    const waiverReason =
      input.waiverReason === undefined
        ? existing.waiverReason
        : input.waiverReason;
    if (parseMoney(discount) > parseMoney(amountDue)) {
      throw validation({
        discount: "The discount cannot exceed the amount due.",
      });
    }
    if (
      parseMoney(discount) > 0n &&
      (waiverReason === null || waiverReason.trim() === "")
    ) {
      throw validation({
        waiverReason: "Enter a reason for the discount or waiver.",
      });
    }
    const balances = await this.repo.invoiceBalances(ctx, [id]);
    const balance = balances.get(id);
    const paid = balance === undefined ? 0n : parseMoney(balance.paid);
    const payable = parseMoney(amountDue) - parseMoney(discount);
    if (payable < paid) {
      throw validation({
        amountDue:
          "The payable amount cannot be less than the amount already paid.",
      });
    }
    const updated = await this.repo.updateInvoice(ctx, id, input.version, {
      ...(input.description === undefined
        ? {}
        : { description: input.description }),
      amountDue,
      discount,
      waiverReason,
      ...(input.dueDate === undefined
        ? {}
        : { dueDate: toDate(input.dueDate) }),
    });
    if (updated === null) {
      throw conflict("This invoice was changed by someone else. Reload.");
    }
    await this.audit.record({
      action: "invoice.updated",
      targetType: "student_invoice",
      targetId: id,
      summary: { version: updated.version },
    });
    return this.detailInvoice(ctx, id);
  }

  async voidInvoice(
    ctx: TenantCtx,
    caller: FinanceCaller,
    id: string,
    input: VoidInvoiceInput,
  ): Promise<Invoice> {
    const outcome = await this.repo.voidInvoice(
      ctx,
      id,
      caller.userId,
      input.reason,
    );
    if (outcome.status === "not_found") throw new AppError("NOT_FOUND");
    if (outcome.status === "invalid_state") {
      throw conflict("This invoice is already void.");
    }
    if (outcome.status === "paid_allocations") {
      throw conflict(
        "This invoice has verified payments allocated; void the payment first.",
      );
    }
    await this.audit.record({
      action: "invoice.voided",
      targetType: "student_invoice",
      targetId: id,
      summary: { reasonProvided: true },
    });
    return this.detailInvoice(ctx, id);
  }

  async listInvoices(
    ctx: TenantCtx,
    schoolId: string,
    query: InvoiceListQuery,
  ): Promise<InvoiceList> {
    const { rows, total, allRows } = await this.repo.listInvoices(
      ctx,
      schoolId,
      query,
    );
    const allIds = allRows.map((row) => row.id);
    const balances = await this.repo.invoiceBalances(ctx, [
      ...new Set([...allIds, ...rows.map((row) => row.id)]),
    ]);
    const items = rows.map((row) => toInvoice(row, balances.get(row.id)));

    let amountDue = 0n;
    let discount = 0n;
    let paid = 0n;
    let outstanding = 0n;
    for (const row of allRows) {
      amountDue += parseMoney(row.amountDue.toString());
      discount += parseMoney(row.discount.toString());
      const balance = balances.get(row.id);
      if (balance !== undefined) {
        paid += parseMoney(balance.paid);
        outstanding += parseMoney(balance.outstanding);
      }
    }
    const summary: InvoiceSummary = {
      amountDue: formatMoney(amountDue),
      discount: formatMoney(discount),
      paid: formatMoney(paid),
      outstanding: formatMoney(outstanding),
    };
    const page = buildPageResult(items, total, query);
    return { ...page, summary };
  }

  async getInvoice(ctx: TenantCtx, id: string): Promise<Invoice> {
    return this.detailInvoice(ctx, id);
  }

  // -------------------------------------------------------------------------
  // Invoice generation for a class
  // -------------------------------------------------------------------------

  private async resolveGeneration(
    ctx: TenantCtx,
    input: GenerateInvoicesInput,
  ): Promise<{
    structure: FeeStructureRow;
    classId: string;
    className: string;
    sectionId: string | undefined;
    sectionName: string | null;
  }> {
    const structure = await this.repo.findFeeStructure(
      ctx,
      input.feeStructureId,
    );
    if (structure === null) {
      throw validation({ feeStructureId: "Choose a valid fee structure." });
    }
    if (!structure.isActive) {
      throw validation({
        feeStructureId: "This fee structure is not active.",
      });
    }
    const classId = input.classId ?? structure.classId;
    if (classId === null) {
      throw validation({ classId: "Choose a class for this generation." });
    }
    if (structure.classId !== null && classId !== structure.classId) {
      throw validation({
        classId: "The fee structure is assigned to another class.",
      });
    }
    if (input.sectionId !== undefined) {
      const section = await this.repo.findSection(ctx, input.sectionId);
      if (section === null) {
        throw validation({ sectionId: "Choose a valid section." });
      }
      if (section.classId !== classId) {
        throw validation({
          sectionId: "The section belongs to another class.",
        });
      }
    }
    const klass = await this.repo.findClass(ctx, classId);
    if (klass === null) throw validation({ classId: "Choose a valid class." });
    const section =
      input.sectionId === undefined
        ? null
        : await this.repo.findSection(ctx, input.sectionId);
    return {
      structure,
      classId,
      className: klass.name,
      sectionId: input.sectionId,
      sectionName: section?.name ?? null,
    };
  }

  async generatePreview(
    ctx: TenantCtx,
    input: GenerateInvoicesInput,
  ): Promise<GenerateInvoicesPreview> {
    const resolved = await this.resolveGeneration(ctx, input);
    const rows = await this.repo.listEnrollmentsForGeneration(ctx, {
      academicYearId: resolved.structure.academicYearId,
      classId: resolved.classId,
      ...(resolved.sectionId === undefined
        ? {}
        : { sectionId: resolved.sectionId }),
      feeStructureId: resolved.structure.id,
      dueDate: toDate(input.dueDate),
    });
    const eligible = rows.filter((row) => !row.alreadyInvoiced).length;
    return {
      feeStructureId: resolved.structure.id,
      feeTypeName: resolved.structure.feeType.name,
      amount: normalizeMoney(resolved.structure.amount.toString()),
      dueDate: input.dueDate,
      className: resolved.className,
      sectionName: resolved.sectionName,
      eligibleCount: eligible,
      alreadyInvoicedCount: rows.length - eligible,
      students: rows.map((row) => ({
        studentId: row.studentId,
        studentCode: row.studentCode,
        fullName: row.fullName,
        enrollmentId: row.enrollmentId,
        className: row.className,
        sectionName: row.sectionName,
        status: row.alreadyInvoiced ? "already_invoiced" : "eligible",
      })),
    };
  }

  async generateInvoices(
    ctx: TenantCtx,
    schoolId: string,
    caller: FinanceCaller,
    input: GenerateInvoicesInput,
  ): Promise<GenerateInvoicesResult> {
    const resolved = await this.resolveGeneration(ctx, input);
    const rows = await this.repo.listEnrollmentsForGeneration(ctx, {
      academicYearId: resolved.structure.academicYearId,
      classId: resolved.classId,
      ...(resolved.sectionId === undefined
        ? {}
        : { sectionId: resolved.sectionId }),
      feeStructureId: resolved.structure.id,
      dueDate: toDate(input.dueDate),
    });
    const eligible = rows.filter((row) => !row.alreadyInvoiced);
    const already = rows.length - eligible.length;
    const result = await this.repo.generateInvoices(
      ctx,
      schoolId,
      input.dueDate.slice(0, 4),
      eligible.map((row) => ({
        schoolId,
        studentId: row.studentId,
        enrollmentId: row.enrollmentId,
        academicYearId: resolved.structure.academicYearId,
        feeTypeId: resolved.structure.feeTypeId,
        feeStructureId: resolved.structure.id,
        description: input.description ?? null,
        amountDue: normalizeMoney(resolved.structure.amount.toString()),
        discount: "0.00",
        dueDate: toDate(input.dueDate),
        createdById: caller.userId,
      })),
    );
    const skipped = already + result.skipped;
    await this.audit.record({
      action: "invoice.generated",
      targetType: "fee_structure",
      targetId: resolved.structure.id,
      summary: {
        classId: resolved.classId,
        created: result.invoiceIds.length,
        skipped,
      },
    });
    return {
      created: result.invoiceIds.length,
      skipped,
      invoiceIds: result.invoiceIds,
    };
  }

  // -------------------------------------------------------------------------
  // Payments
  // -------------------------------------------------------------------------

  private async detailPayment(ctx: TenantCtx, id: string): Promise<Payment> {
    const row = await this.repo.findPayment(ctx, id);
    if (row === null) throw new AppError("NOT_FOUND");
    const unallocated = await this.repo.paymentUnallocated(ctx, [id]);
    return toPayment(row, unallocated.get(id) ?? "0.00");
  }

  async recordPayment(
    ctx: TenantCtx,
    schoolId: string,
    caller: FinanceCaller,
    input: RecordPaymentInput,
  ): Promise<Payment> {
    const student = await this.repo.findStudent(ctx, input.studentId);
    if (student === null) {
      throw validation({ studentId: "Choose a valid student." });
    }
    const amount = normalizeMoney(input.amount);
    if (parseMoney(amount) <= 0n) {
      throw validation({
        amount: "The payment amount must be greater than zero.",
      });
    }
    const created = await this.repo.recordPayment(
      ctx,
      schoolId,
      input.paidOn.slice(0, 4),
      {
        schoolId,
        studentId: input.studentId,
        amount,
        method: input.method,
        reference: input.reference ?? null,
        paidOn: toDate(input.paidOn),
        recordedById: caller.userId,
      },
    );
    await this.audit.record({
      action: "payment.recorded",
      targetType: "payment",
      targetId: created.id,
      summary: { method: created.method, studentId: created.studentId },
    });
    return this.detailPayment(ctx, created.id);
  }

  async getPayment(ctx: TenantCtx, id: string): Promise<Payment> {
    return this.detailPayment(ctx, id);
  }

  async listPayments(
    ctx: TenantCtx,
    schoolId: string,
    query: PaymentListQuery,
  ): Promise<PaymentList> {
    const { rows, total } = await this.repo.listPayments(ctx, schoolId, query);
    const unallocatedMap = await this.repo.paymentUnallocated(
      ctx,
      rows.map((row) => row.id),
    );
    const items = rows.map((row) =>
      toPayment(row, unallocatedMap.get(row.id) ?? "0.00"),
    );
    return buildPageResult(items, total, query);
  }

  async verifyPayment(
    ctx: TenantCtx,
    schoolId: string,
    caller: FinanceCaller,
    id: string,
    input: VerifyPaymentInput,
  ): Promise<Payment> {
    const settings = await this.repo.settings(ctx, schoolId);
    const outcome = await this.repo.verifyPayment(ctx, {
      paymentId: id,
      verifierId: caller.userId,
      selfVerifyAllowed: settings?.allowPaymentSelfVerify ?? false,
      ...(input.allocations === undefined
        ? {}
        : {
            allocations: input.allocations.map((allocation) => ({
              invoiceId: allocation.invoiceId,
              amount: allocation.amount,
            })),
          }),
    });
    if (outcome.status === "not_found") throw new AppError("NOT_FOUND");
    if (outcome.status === "invalid_state") {
      throw conflict("This payment is not awaiting verification.");
    }
    if (outcome.status === "forbidden_self") {
      throw new AppError(
        "FORBIDDEN",
        "The person who recorded a payment cannot verify it.",
      );
    }
    if (outcome.status === "validation") {
      throw validation(outcome.fieldErrors);
    }
    const payment = await this.detailPayment(ctx, id);
    await this.audit.record({
      action: "payment.verified",
      targetType: "payment",
      targetId: id,
      summary: {
        allocationCount: outcome.allocationCount,
        invoiceCount: outcome.invoiceIds.length,
        selfVerifyOverride: payment.selfVerifyOverride,
      },
    });
    return payment;
  }

  async rejectPayment(
    ctx: TenantCtx,
    caller: FinanceCaller,
    id: string,
    input: RejectPaymentInput,
  ): Promise<Payment> {
    const outcome = await this.repo.transitionRecordedPayment(
      ctx,
      id,
      "reject",
      input.reason,
    );
    if (outcome.status === "not_found") throw new AppError("NOT_FOUND");
    if (outcome.status === "invalid_state") {
      throw conflict("Only a recorded payment can be rejected.");
    }
    await this.audit.record({
      action: "payment.rejected",
      targetType: "payment",
      targetId: id,
      summary: { reasonProvided: true },
    });
    return this.detailPayment(ctx, id);
  }

  async voidPayment(
    ctx: TenantCtx,
    caller: FinanceCaller,
    id: string,
    input: VoidPaymentInput,
  ): Promise<Payment> {
    const outcome = await this.repo.voidPayment(
      ctx,
      id,
      caller.userId,
      input.reason,
    );
    if (outcome.status === "not_found") throw new AppError("NOT_FOUND");
    if (outcome.status === "invalid_state") {
      throw conflict("Only a verified payment can be voided.");
    }
    await this.audit.record({
      action: "payment.voided",
      targetType: "payment",
      targetId: id,
      summary: {
        reasonProvided: true,
        invoiceCount: outcome.invoiceIds.length,
      },
    });
    return this.detailPayment(ctx, id);
  }

  // -------------------------------------------------------------------------

  private mapUnique(error: unknown, field: string, message: string): unknown {
    const prismaError = error as { code?: string; meta?: { target?: unknown } };
    if (prismaError.code === "P2002") {
      return validation({ [field]: message });
    }
    return error;
  }
}
