import { Inject, Injectable } from "@nestjs/common";
import type {
  FeeStructureListQuery,
  FeeTypeListQuery,
  InvoiceListQuery,
  PaymentListQuery,
} from "@sms/contracts";
import {
  escapeLike,
  paginationArgs,
} from "../../common/pagination/pagination.js";
import { PrismaService } from "../../database/prisma.service.js";
import type { TenantCtx } from "../../database/tenant-context.js";
import {
  invoiceBalances,
  lockInvoiceRows,
  lockPaymentRow,
  nextNumber,
  paymentUnallocatedMap,
} from "../../database/tenant-raw.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { formatMoney, parseMoney } from "./money.js";

export const INVOICE_INCLUDE = {
  student: { select: { studentCode: true, fullName: true } },
  enrollment: {
    select: {
      classId: true,
      class: { select: { name: true } },
      sectionId: true,
      section: { select: { name: true } },
    },
  },
  academicYear: { select: { name: true } },
  feeType: { select: { name: true } },
  createdBy: { select: { name: true } },
} as const;

export type InvoiceRow = Prisma.StudentInvoiceGetPayload<{
  include: typeof INVOICE_INCLUDE;
}>;

export const PAYMENT_INCLUDE = {
  student: { select: { studentCode: true, fullName: true } },
  recordedBy: { select: { name: true } },
  verifiedBy: { select: { name: true } },
  allocations: {
    where: { reversedAt: null },
    include: { invoice: { select: { invoiceNo: true } } },
  },
} as const;

export type PaymentRow = Prisma.PaymentGetPayload<{
  include: typeof PAYMENT_INCLUDE;
}>;

export const FEE_STRUCTURE_INCLUDE = {
  academicYear: { select: { name: true } },
  class: { select: { name: true } },
  feeType: { select: { name: true } },
} as const;

export type FeeStructureRow = Prisma.FeeStructureGetPayload<{
  include: typeof FEE_STRUCTURE_INCLUDE;
}>;

export interface InvoiceTotalsSourceRow {
  readonly id: string;
  readonly amountDue: Prisma.Decimal;
  readonly discount: Prisma.Decimal;
}

export interface VerifyAllocationInput {
  readonly invoiceId: string;
  readonly amount: string;
}

export type VerifyPaymentOutcome =
  | { readonly status: "not_found" }
  | { readonly status: "invalid_state"; readonly current: string }
  | { readonly status: "forbidden_self" }
  | {
      readonly status: "validation";
      readonly fieldErrors: Record<string, string>;
    }
  | {
      readonly status: "ok";
      readonly paymentId: string;
      readonly invoiceIds: string[];
      readonly allocationCount: number;
    };

export type PaymentTransitionOutcome =
  | { readonly status: "not_found" }
  | { readonly status: "invalid_state"; readonly current: string }
  | {
      readonly status: "ok";
      readonly paymentId: string;
      readonly invoiceIds: string[];
    };

export type InvoiceVoidOutcome =
  | { readonly status: "not_found" }
  | { readonly status: "invalid_state"; readonly current: string }
  | { readonly status: "paid_allocations" }
  | { readonly status: "ok" };

/**
 * Fees repository (P10-02..P10-05, 05_Schema §3.7). Tenant-scoped Prisma client
 * only — forced RLS is the authoritative boundary. Raw SQL (view reads, row
 * locks, next_number) lives in tenant-raw.ts (P1-08b).
 */
@Injectable()
export class FeesRepository {
  constructor(@Inject(PrismaService) private readonly db: PrismaService) {}

  // -------------------------------------------------------------------------
  // Lookups
  // -------------------------------------------------------------------------

  settings(
    ctx: TenantCtx,
    schoolId: string,
  ): Promise<{ allowPaymentSelfVerify: boolean } | null> {
    return this.db.forTenant(ctx).schoolSetting.findUnique({
      where: { schoolId },
      select: { allowPaymentSelfVerify: true },
    });
  }

  findAcademicYear(ctx: TenantCtx, id: string): Promise<{ id: string } | null> {
    return this.db
      .forTenant(ctx)
      .academicYear.findUnique({ where: { id }, select: { id: true } });
  }

  findCurrentAcademicYear(ctx: TenantCtx): Promise<{ id: string } | null> {
    return this.db.forTenant(ctx).academicYear.findFirst({
      where: { isCurrent: true },
      select: { id: true },
      orderBy: { startsOn: "desc" },
    });
  }

  findClass(
    ctx: TenantCtx,
    id: string,
  ): Promise<{ id: string; name: string } | null> {
    return this.db
      .forTenant(ctx)
      .class.findUnique({ where: { id }, select: { id: true, name: true } });
  }

  findSection(
    ctx: TenantCtx,
    id: string,
  ): Promise<{ id: string; classId: string; name: string } | null> {
    return this.db.forTenant(ctx).section.findUnique({
      where: { id },
      select: { id: true, classId: true, name: true },
    });
  }

  findStudent(ctx: TenantCtx, id: string): Promise<{ id: string } | null> {
    return this.db
      .forTenant(ctx)
      .student.findUnique({ where: { id }, select: { id: true } });
  }

  findEnrollmentForStudent(
    ctx: TenantCtx,
    input: {
      studentId: string;
      enrollmentId?: string;
      academicYearId?: string;
    },
  ): Promise<{
    id: string;
    studentId: string;
    academicYearId: string;
    classId: string;
    sectionId: string | null;
  } | null> {
    if (input.enrollmentId !== undefined) {
      return this.db.forTenant(ctx).studentEnrollment.findFirst({
        where: {
          id: input.enrollmentId,
          studentId: input.studentId,
          status: "active",
        },
        select: {
          id: true,
          studentId: true,
          academicYearId: true,
          classId: true,
          sectionId: true,
        },
      });
    }
    return this.db.forTenant(ctx).studentEnrollment.findFirst({
      where: {
        studentId: input.studentId,
        status: "active",
        ...(input.academicYearId === undefined
          ? {}
          : { academicYearId: input.academicYearId }),
      },
      select: {
        id: true,
        studentId: true,
        academicYearId: true,
        classId: true,
        sectionId: true,
      },
      orderBy: { createdAt: "desc" },
    });
  }

  // -------------------------------------------------------------------------
  // Fee types
  // -------------------------------------------------------------------------

  async listFeeTypes(
    ctx: TenantCtx,
    schoolId: string,
    query: FeeTypeListQuery,
  ): Promise<{
    rows: Prisma.FeeTypeGetPayload<object>[];
    total: number;
  }> {
    const and: Prisma.FeeTypeWhereInput[] = [{ schoolId }];
    if (query.search !== undefined) {
      const escaped = escapeLike(query.search);
      and.push({
        OR: [
          { name: { contains: escaped, mode: "insensitive" } },
          { code: { contains: escaped, mode: "insensitive" } },
        ],
      });
    }
    const where: Prisma.FeeTypeWhereInput = { AND: and };
    const args = paginationArgs(query);
    const sortBy = query.sortBy ?? "name";
    return this.db.tenantTransaction(ctx, async (tx) => {
      const [total, rows] = await Promise.all([
        tx.feeType.count({ where }),
        tx.feeType.findMany({
          where,
          orderBy: [{ [sortBy]: query.sortOrder }, { id: query.sortOrder }],
          skip: args.skip,
          take: args.take,
        }),
      ]);
      return { rows, total };
    });
  }

  findFeeType(
    ctx: TenantCtx,
    id: string,
  ): Promise<Prisma.FeeTypeGetPayload<object> | null> {
    return this.db.forTenant(ctx).feeType.findUnique({ where: { id } });
  }

  createFeeType(
    ctx: TenantCtx,
    data: Prisma.FeeTypeUncheckedCreateInput,
  ): Promise<Prisma.FeeTypeGetPayload<object>> {
    return this.db.forTenant(ctx).feeType.create({ data });
  }

  updateFeeType(
    ctx: TenantCtx,
    id: string,
    data: Prisma.FeeTypeUncheckedUpdateInput,
  ): Promise<Prisma.FeeTypeGetPayload<object>> {
    return this.db.forTenant(ctx).feeType.update({ where: { id }, data });
  }

  // -------------------------------------------------------------------------
  // Fee structures
  // -------------------------------------------------------------------------

  async listFeeStructures(
    ctx: TenantCtx,
    schoolId: string,
    query: FeeStructureListQuery,
  ): Promise<{ rows: FeeStructureRow[]; total: number }> {
    const and: Prisma.FeeStructureWhereInput[] = [{ schoolId }];
    if (query.academicYearId !== undefined) {
      and.push({ academicYearId: query.academicYearId });
    }
    if (query.classId !== undefined) and.push({ classId: query.classId });
    if (query.feeTypeId !== undefined) and.push({ feeTypeId: query.feeTypeId });
    if (query.isActive !== undefined) and.push({ isActive: query.isActive });
    if (query.search !== undefined) {
      const escaped = escapeLike(query.search);
      and.push({
        OR: [
          { feeType: { name: { contains: escaped, mode: "insensitive" } } },
          { class: { name: { contains: escaped, mode: "insensitive" } } },
        ],
      });
    }
    const where: Prisma.FeeStructureWhereInput = { AND: and };
    const args = paginationArgs(query);
    const sortBy = query.sortBy ?? "createdAt";
    return this.db.tenantTransaction(ctx, async (tx) => {
      const [total, rows] = await Promise.all([
        tx.feeStructure.count({ where }),
        tx.feeStructure.findMany({
          where,
          include: FEE_STRUCTURE_INCLUDE,
          orderBy: [{ [sortBy]: query.sortOrder }, { id: query.sortOrder }],
          skip: args.skip,
          take: args.take,
        }),
      ]);
      return { rows, total };
    });
  }

  findFeeStructure(
    ctx: TenantCtx,
    id: string,
  ): Promise<FeeStructureRow | null> {
    return this.db
      .forTenant(ctx)
      .feeStructure.findUnique({
        where: { id },
        include: FEE_STRUCTURE_INCLUDE,
      });
  }

  createFeeStructure(
    ctx: TenantCtx,
    data: Prisma.FeeStructureUncheckedCreateInput,
  ): Promise<FeeStructureRow> {
    return this.db
      .forTenant(ctx)
      .feeStructure.create({ data, include: FEE_STRUCTURE_INCLUDE });
  }

  async updateFeeStructure(
    ctx: TenantCtx,
    id: string,
    version: number,
    data: Prisma.FeeStructureUncheckedUpdateInput,
  ): Promise<FeeStructureRow | null> {
    return this.db.tenantTransaction(ctx, async (tx) => {
      const updated = await tx.feeStructure.updateMany({
        where: { id, version },
        data: { ...data, version: { increment: 1 } },
      });
      if (updated.count === 0) return null;
      return tx.feeStructure.findUnique({
        where: { id },
        include: FEE_STRUCTURE_INCLUDE,
      });
    });
  }

  // -------------------------------------------------------------------------
  // Invoice data
  // -------------------------------------------------------------------------

  findInvoice(ctx: TenantCtx, id: string): Promise<InvoiceRow | null> {
    return this.db
      .forTenant(ctx)
      .studentInvoice.findUnique({ where: { id }, include: INVOICE_INCLUDE });
  }

  async createInvoice(
    ctx: TenantCtx,
    schoolId: string,
    scope: string,
    data: Omit<Prisma.StudentInvoiceUncheckedCreateInput, "invoiceNo">,
  ): Promise<InvoiceRow> {
    return this.db.tenantTransaction(ctx, async (tx) => {
      const number = await nextNumber(tx, schoolId, "invoice", scope);
      const invoiceNo = `INV-${scope}-${String(number).padStart(4, "0")}`;
      return tx.studentInvoice.create({
        data: { ...data, invoiceNo },
        include: INVOICE_INCLUDE,
      });
    });
  }

  async updateInvoice(
    ctx: TenantCtx,
    id: string,
    version: number,
    data: Prisma.StudentInvoiceUncheckedUpdateInput,
  ): Promise<InvoiceRow | null> {
    return this.db.tenantTransaction(ctx, async (tx) => {
      const updated = await tx.studentInvoice.updateMany({
        where: { id, version },
        data: { ...data, version: { increment: 1 } },
      });
      if (updated.count === 0) return null;
      return tx.studentInvoice.findUnique({
        where: { id },
        include: INVOICE_INCLUDE,
      });
    });
  }

  async voidInvoice(
    ctx: TenantCtx,
    id: string,
    userId: string,
    reason: string,
  ): Promise<InvoiceVoidOutcome> {
    return this.db.tenantTransaction(ctx, async (tx) => {
      const invoice = await tx.studentInvoice.findUnique({
        where: { id },
        select: { id: true, status: true, schoolId: true },
      });
      if (invoice === null) return { status: "not_found" };
      if (invoice.status === "void") {
        return { status: "invalid_state", current: invoice.status };
      }
      const balances = await invoiceBalances(tx, [id]);
      const balance = balances.get(id);
      if (balance !== undefined && parseMoney(balance.paid) > 0n) {
        return { status: "paid_allocations" };
      }
      await tx.studentInvoice.update({
        where: { id },
        data: {
          status: "void",
          voidedAt: new Date(),
          voidedById: userId,
          voidReason: reason,
          version: { increment: 1 },
        },
      });
      return { status: "ok" };
    });
  }

  async listInvoices(
    ctx: TenantCtx,
    schoolId: string,
    query: InvoiceListQuery,
  ): Promise<{
    rows: InvoiceRow[];
    total: number;
    allRows: InvoiceTotalsSourceRow[];
  }> {
    const and: Prisma.StudentInvoiceWhereInput[] = [{ schoolId }];
    if (query.academicYearId !== undefined) {
      and.push({ academicYearId: query.academicYearId });
    }
    if (query.classId !== undefined) {
      and.push({ enrollment: { classId: query.classId } });
    }
    if (query.feeTypeId !== undefined) and.push({ feeTypeId: query.feeTypeId });
    if (query.status !== undefined) and.push({ status: query.status });
    if (query.dueFrom !== undefined) {
      and.push({
        dueDate: { gte: new Date(`${query.dueFrom}T00:00:00.000Z`) },
      });
    }
    if (query.dueTo !== undefined) {
      and.push({ dueDate: { lte: new Date(`${query.dueTo}T00:00:00.000Z`) } });
    }
    if (query.search !== undefined) {
      const escaped = escapeLike(query.search);
      and.push({
        OR: [
          { invoiceNo: { contains: escaped, mode: "insensitive" } },
          {
            student: {
              fullName: { contains: escaped, mode: "insensitive" },
            },
          },
          {
            student: {
              studentCode: { contains: escaped, mode: "insensitive" },
            },
          },
        ],
      });
    }
    const where: Prisma.StudentInvoiceWhereInput = { AND: and };
    const args = paginationArgs(query);
    const sortBy = query.sortBy ?? "dueDate";
    return this.db.tenantTransaction(ctx, async (tx) => {
      const [total, rows, allRows] = await Promise.all([
        tx.studentInvoice.count({ where }),
        tx.studentInvoice.findMany({
          where,
          include: INVOICE_INCLUDE,
          orderBy: [{ [sortBy]: query.sortOrder }, { id: query.sortOrder }],
          skip: args.skip,
          take: args.take,
        }),
        tx.studentInvoice.findMany({
          where,
          select: { id: true, amountDue: true, discount: true },
        }),
      ]);
      return { rows, total, allRows };
    });
  }

  invoiceBalances(
    ctx: TenantCtx,
    invoiceIds: readonly string[],
  ): Promise<
    Map<string, { payable: string; paid: string; outstanding: string }>
  > {
    return this.db.tenantTransaction(ctx, (tx) =>
      invoiceBalances(tx, invoiceIds),
    );
  }

  async listEnrollmentsForGeneration(
    ctx: TenantCtx,
    filter: {
      academicYearId: string;
      classId: string;
      sectionId?: string;
      feeStructureId: string;
      dueDate: Date;
    },
  ): Promise<
    Array<{
      studentId: string;
      studentCode: string;
      fullName: string;
      enrollmentId: string;
      className: string;
      sectionName: string | null;
      alreadyInvoiced: boolean;
    }>
  > {
    const subjects = await this.db.forTenant(ctx).studentEnrollment.findMany({
      where: {
        academicYearId: filter.academicYearId,
        classId: filter.classId,
        ...(filter.sectionId === undefined
          ? {}
          : { sectionId: filter.sectionId }),
        status: "active",
        student: { deletedAt: null },
      },
      select: {
        id: true,
        studentId: true,
        student: { select: { studentCode: true, fullName: true } },
        class: { select: { name: true } },
        section: { select: { name: true } },
      },
      orderBy: [{ rollNo: "asc" }, { student: { fullName: "asc" } }],
    });
    const existing = await this.db.forTenant(ctx).studentInvoice.findMany({
      where: {
        feeStructureId: filter.feeStructureId,
        dueDate: filter.dueDate,
        enrollmentId: { in: subjects.map((row) => row.id) },
      },
      select: { enrollmentId: true },
    });
    const invoiced = new Set(existing.map((row) => row.enrollmentId));
    return subjects.map((row) => ({
      studentId: row.studentId,
      studentCode: row.student.studentCode,
      fullName: row.student.fullName,
      enrollmentId: row.id,
      className: row.class.name,
      sectionName: row.section?.name ?? null,
      alreadyInvoiced: invoiced.has(row.id),
    }));
  }

  async generateInvoices(
    ctx: TenantCtx,
    schoolId: string,
    scope: string,
    data: Omit<Prisma.StudentInvoiceUncheckedCreateInput, "invoiceNo">[],
  ): Promise<{ invoiceIds: string[]; skipped: number }> {
    return this.db.tenantTransaction(ctx, async (tx) => {
      const invoiceIds: string[] = [];
      let skipped = 0;
      for (const row of data) {
        const existing = await tx.studentInvoice.findFirst({
          where: {
            schoolId,
            enrollmentId: row.enrollmentId,
            feeStructureId: row.feeStructureId,
            dueDate: row.dueDate,
          },
          select: { id: true },
        });
        if (existing !== null) {
          skipped += 1;
          continue;
        }
        try {
          const number = await nextNumber(tx, schoolId, "invoice", scope);
          const invoiceNo = `INV-${scope}-${String(number).padStart(4, "0")}`;
          const created = await tx.studentInvoice.create({
            data: { ...row, invoiceNo },
            select: { id: true },
          });
          invoiceIds.push(created.id);
        } catch {
          // Unique violation from a concurrent generation -> skip duplicate.
          skipped += 1;
        }
      }
      return { invoiceIds, skipped };
    });
  }

  // -------------------------------------------------------------------------
  // Payments
  // -------------------------------------------------------------------------

  async recordPayment(
    ctx: TenantCtx,
    schoolId: string,
    scope: string,
    data: Omit<Prisma.PaymentUncheckedCreateInput, "receiptNo">,
  ): Promise<PaymentRow> {
    return this.db.tenantTransaction(ctx, async (tx) => {
      const number = await nextNumber(tx, schoolId, "receipt", scope);
      const receiptNo = `RCP-${scope}-${String(number).padStart(4, "0")}`;
      return tx.payment.create({
        data: { ...data, receiptNo },
        include: PAYMENT_INCLUDE,
      });
    });
  }

  findPayment(ctx: TenantCtx, id: string): Promise<PaymentRow | null> {
    return this.db
      .forTenant(ctx)
      .payment.findUnique({ where: { id }, include: PAYMENT_INCLUDE });
  }

  async listPayments(
    ctx: TenantCtx,
    schoolId: string,
    query: PaymentListQuery,
  ): Promise<{ rows: PaymentRow[]; total: number }> {
    const and: Prisma.PaymentWhereInput[] = [{ schoolId }];
    if (query.status !== undefined) and.push({ status: query.status });
    if (query.method !== undefined) and.push({ method: query.method });
    if (query.studentId !== undefined) and.push({ studentId: query.studentId });
    if (query.dateFrom !== undefined) {
      and.push({
        paidOn: { gte: new Date(`${query.dateFrom}T00:00:00.000Z`) },
      });
    }
    if (query.dateTo !== undefined) {
      and.push({ paidOn: { lte: new Date(`${query.dateTo}T00:00:00.000Z`) } });
    }
    if (query.search !== undefined) {
      const escaped = escapeLike(query.search);
      and.push({
        OR: [
          { receiptNo: { contains: escaped, mode: "insensitive" } },
          { reference: { contains: escaped, mode: "insensitive" } },
          {
            student: { fullName: { contains: escaped, mode: "insensitive" } },
          },
          {
            student: {
              studentCode: { contains: escaped, mode: "insensitive" },
            },
          },
        ],
      });
    }
    const where: Prisma.PaymentWhereInput = { AND: and };
    const args = paginationArgs(query);
    const sortBy = query.sortBy ?? "paidOn";
    return this.db.tenantTransaction(ctx, async (tx) => {
      const [total, rows] = await Promise.all([
        tx.payment.count({ where }),
        tx.payment.findMany({
          where,
          include: PAYMENT_INCLUDE,
          orderBy: [{ [sortBy]: query.sortOrder }, { id: query.sortOrder }],
          skip: args.skip,
          take: args.take,
        }),
      ]);
      return { rows, total };
    });
  }

  paymentUnallocated(
    ctx: TenantCtx,
    paymentIds: readonly string[],
  ): Promise<Map<string, string>> {
    return this.db.tenantTransaction(ctx, (tx) =>
      paymentUnallocatedMap(tx, paymentIds),
    );
  }

  async verifyPayment(
    ctx: TenantCtx,
    input: {
      paymentId: string;
      verifierId: string;
      selfVerifyAllowed: boolean;
      allocations?: readonly { invoiceId: string; amount: string }[];
    },
  ): Promise<VerifyPaymentOutcome> {
    return this.db.tenantTransaction(ctx, async (tx) => {
      const before = await tx.payment.findUnique({
        where: { id: input.paymentId },
        select: { status: true },
      });
      if (before === null) return { status: "not_found" };
      if (before.status !== "recorded") {
        return { status: "invalid_state", current: before.status };
      }
      const locked = await lockPaymentRow(tx, input.paymentId);
      if (!locked) return { status: "not_found" };
      const payment = await tx.payment.findUnique({
        where: { id: input.paymentId },
        include: { student: { select: { id: true } } },
      });
      if (payment === null) return { status: "not_found" };
      if (payment.status !== "recorded") {
        return { status: "invalid_state", current: payment.status };
      }
      const isSelf = payment.recordedById === input.verifierId;
      if (isSelf && !input.selfVerifyAllowed) {
        return { status: "forbidden_self" };
      }
      const paymentAmount = parseMoney(payment.amount.toString());
      const fieldErrors: Record<string, string> = {};
      const planned: { invoiceId: string; amount: bigint }[] = [];

      if (input.allocations !== undefined) {
        const seen = new Set<string>();
        let total = 0n;
        for (const allocation of input.allocations) {
          if (seen.has(allocation.invoiceId)) {
            fieldErrors.allocations = "Each invoice may appear only once.";
            break;
          }
          seen.add(allocation.invoiceId);
          const cents = parseMoney(allocation.amount);
          if (cents <= 0n) {
            fieldErrors.allocations = "Allocation amounts must be positive.";
            break;
          }
          total += cents;
          planned.push({ invoiceId: allocation.invoiceId, amount: cents });
        }
        if (total > paymentAmount) {
          fieldErrors.allocations =
            "The allocations cannot exceed the payment amount.";
        }
        if (Object.keys(fieldErrors).length > 0) {
          return { status: "validation", fieldErrors };
        }
        const invoiceIds = planned.map((item) => item.invoiceId);
        const invoices = await tx.studentInvoice.findMany({
          where: { id: { in: invoiceIds } },
          select: { id: true, studentId: true, status: true },
        });
        if (invoices.length !== invoiceIds.length) {
          return {
            status: "validation",
            fieldErrors: { allocations: "Choose valid invoices." },
          };
        }
        for (const invoice of invoices) {
          if (
            invoice.studentId !== payment.studentId ||
            invoice.status === "void"
          ) {
            return {
              status: "validation",
              fieldErrors: {
                allocations:
                  "Every invoice must belong to the payment's student and be open.",
              },
            };
          }
        }
        await lockInvoiceRows(tx, invoiceIds);
        const balances = await invoiceBalances(tx, invoiceIds);
        for (const item of planned) {
          const balance = balances.get(item.invoiceId);
          const outstanding =
            balance === undefined ? 0n : parseMoney(balance.outstanding);
          if (item.amount > outstanding) {
            return {
              status: "validation",
              fieldErrors: {
                allocations:
                  "An allocation cannot exceed the invoice's outstanding amount.",
              },
            };
          }
        }
      } else {
        const invoices = await tx.studentInvoice.findMany({
          where: {
            studentId: payment.studentId,
            status: { in: ["open", "partially_paid"] },
          },
          select: { id: true },
          orderBy: [{ dueDate: "asc" }, { id: "asc" }],
        });
        const invoiceIds = invoices.map((row) => row.id);
        await lockInvoiceRows(tx, invoiceIds);
        const balances = await invoiceBalances(tx, invoiceIds);
        let remaining = paymentAmount;
        for (const invoiceId of invoiceIds) {
          if (remaining <= 0n) break;
          const balance = balances.get(invoiceId);
          const outstanding =
            balance === undefined ? 0n : parseMoney(balance.outstanding);
          if (outstanding <= 0n) continue;
          const amount = remaining < outstanding ? remaining : outstanding;
          planned.push({ invoiceId, amount });
          remaining -= amount;
        }
      }

      const affectedIds = planned.map((item) => item.invoiceId);
      for (const item of planned) {
        await tx.paymentAllocation.create({
          data: {
            schoolId: payment.schoolId,
            paymentId: payment.id,
            invoiceId: item.invoiceId,
            amount: formatMoney(item.amount),
            createdById: input.verifierId,
          },
        });
      }
      await tx.payment.update({
        where: { id: payment.id },
        data: {
          status: "verified",
          verifiedById: input.verifierId,
          verifiedAt: new Date(),
          selfVerifyOverride: isSelf,
          version: { increment: 1 },
        },
      });
      await this.recomputeInvoiceStatuses(tx, affectedIds);

      return {
        status: "ok",
        paymentId: payment.id,
        invoiceIds: affectedIds,
        allocationCount: planned.length,
      };
    });
  }

  async transitionRecordedPayment(
    ctx: TenantCtx,
    paymentId: string,
    action: "reject",
    reason: string,
  ): Promise<PaymentTransitionOutcome> {
    return this.db.tenantTransaction(ctx, async (tx) => {
      const payment = await tx.payment.findUnique({
        where: { id: paymentId },
        select: { id: true, status: true },
      });
      if (payment === null) return { status: "not_found" };
      if (payment.status !== "recorded") {
        return { status: "invalid_state", current: payment.status };
      }
      await tx.payment.update({
        where: { id: paymentId },
        data: {
          status: "rejected",
          rejectedReason: reason,
          version: { increment: 1 },
        },
      });
      return { status: "ok", paymentId, invoiceIds: [] };
    });
  }

  async voidPayment(
    ctx: TenantCtx,
    paymentId: string,
    userId: string,
    reason: string,
  ): Promise<PaymentTransitionOutcome> {
    return this.db.tenantTransaction(ctx, async (tx) => {
      const before = await tx.payment.findUnique({
        where: { id: paymentId },
        select: { id: true, status: true },
      });
      if (before === null) return { status: "not_found" };
      if (before.status !== "verified") {
        return { status: "invalid_state", current: before.status };
      }
      const locked = await lockPaymentRow(tx, paymentId);
      if (!locked) return { status: "not_found" };
      const payment = await tx.payment.findUnique({
        where: { id: paymentId },
        select: { id: true, status: true },
      });
      if (payment === null) return { status: "not_found" };
      if (payment.status !== "verified") {
        return { status: "invalid_state", current: payment.status };
      }
      const active = await tx.paymentAllocation.findMany({
        where: { paymentId, reversedAt: null },
        select: { invoiceId: true },
      });
      const affectedIds = [...new Set(active.map((row) => row.invoiceId))];
      await tx.paymentAllocation.updateMany({
        where: { paymentId, reversedAt: null },
        data: { reversedAt: new Date(), reversedById: userId },
      });
      await tx.payment.update({
        where: { id: paymentId },
        data: {
          status: "voided",
          voidedAt: new Date(),
          voidedById: userId,
          voidReason: reason,
          version: { increment: 1 },
        },
      });
      await this.recomputeInvoiceStatuses(tx, affectedIds);
      return { status: "ok", paymentId, invoiceIds: affectedIds };
    });
  }

  private async recomputeInvoiceStatuses(
    tx: Prisma.TransactionClient,
    invoiceIds: readonly string[],
  ): Promise<void> {
    if (invoiceIds.length === 0) return;
    const balances = await invoiceBalances(tx, invoiceIds);
    for (const invoiceId of invoiceIds) {
      const balance = balances.get(invoiceId);
      if (balance === undefined) continue;
      const paid = parseMoney(balance.paid);
      const outstanding = parseMoney(balance.outstanding);
      const payable = parseMoney(balance.payable);
      const status =
        outstanding <= 0n || paid >= payable
          ? "paid"
          : paid > 0n
            ? "partially_paid"
            : "open";
      await tx.studentInvoice.update({
        where: { id: invoiceId },
        data: { status, version: { increment: 1 } },
      });
    }
  }
}
