import { z } from "zod";
import { IsoDateSchema } from "../academics/index.js";
import {
  feeFrequencySchema,
  invoiceStatusSchema,
  paymentMethodSchema,
  paymentStatusSchema,
  type InvoiceStatus,
  type PaymentStatus,
} from "../enums/index.js";
export type { InvoiceStatus, PaymentStatus };
export { invoiceStatusSchema, paymentStatusSchema };
import { PageQuerySchema, paginatedSchema } from "../pagination/index.js";

/**
 * Fees & payments contracts (P10-02..P10-05, 05_Schema §3.7, US-040..US-044).
 * Strict objects; `schoolId` is never accepted from client input (S-03).
 * Money is always a decimal string; balances are server-computed only.
 */

/** Money string: up to 12 integer digits, at most 2 decimals. */
export const MoneyStringSchema = z
  .string()
  .trim()
  .regex(/^\d{1,10}(\.\d{1,2})?$/, "Enter an amount with up to 2 decimals.");

function moneyCents(value: string): bigint {
  const [whole = "0", fraction = ""] = value.split(".");
  return BigInt(whole) * 100n + BigInt((fraction + "00").slice(0, 2));
}

const REASON_MIN_LENGTH = 3;
const REASON_MAX_LENGTH = 200;
export const FeeReasonSchema = z
  .string()
  .trim()
  .min(REASON_MIN_LENGTH, "Enter a reason (at least 3 characters).")
  .max(REASON_MAX_LENGTH, "Use at most 200 characters.");

// ---------------------------------------------------------------------------
// Fee types (setup)
// ---------------------------------------------------------------------------

export const FeeTypeSchema = z.strictObject({
  id: z.string().uuid(),
  name: z.string(),
  code: z.string(),
  isActive: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type FeeType = z.infer<typeof FeeTypeSchema>;

export const FEE_TYPE_SORT_FIELDS = ["name", "code", "createdAt"] as const;
export const FeeTypeListQuerySchema = PageQuerySchema(FEE_TYPE_SORT_FIELDS);
export type FeeTypeListQuery = z.infer<typeof FeeTypeListQuerySchema>;

export const FeeTypeListSchema = paginatedSchema(FeeTypeSchema);
export type FeeTypeList = z.infer<typeof FeeTypeListSchema>;

export const CreateFeeTypeSchema = z.strictObject({
  name: z.string().trim().min(1).max(100),
  code: z
    .string()
    .trim()
    .min(1)
    .max(30)
    .transform((value) => value.toUpperCase()),
  isActive: z.boolean().optional(),
});
export type CreateFeeTypeInput = z.infer<typeof CreateFeeTypeSchema>;

export const UpdateFeeTypeSchema = z.strictObject({
  name: z.string().trim().min(1).max(100).optional(),
  code: z
    .string()
    .trim()
    .min(1)
    .max(30)
    .transform((value) => value.toUpperCase())
    .optional(),
  isActive: z.boolean().optional(),
});
export type UpdateFeeTypeInput = z.infer<typeof UpdateFeeTypeSchema>;

// ---------------------------------------------------------------------------
// Fee structures (setup)
// ---------------------------------------------------------------------------

export const FeeStructureSchema = z.strictObject({
  id: z.string().uuid(),
  academicYearId: z.string().uuid(),
  academicYearName: z.string(),
  classId: z.string().uuid().nullable(),
  className: z.string().nullable(),
  feeTypeId: z.string().uuid(),
  feeTypeName: z.string(),
  amount: z.string(),
  frequency: feeFrequencySchema,
  dueDay: z.number().int().min(1).max(28).nullable(),
  isActive: z.boolean(),
  version: z.number().int().min(1),
  createdAt: z.string(),
});
export type FeeStructure = z.infer<typeof FeeStructureSchema>;

export const FEE_STRUCTURE_SORT_FIELDS = [
  "createdAt",
  "amount",
  "frequency",
] as const;
export const FeeStructureListQuerySchema = PageQuerySchema(
  FEE_STRUCTURE_SORT_FIELDS,
).extend({
  academicYearId: z.string().uuid().optional(),
  classId: z.string().uuid().optional(),
  feeTypeId: z.string().uuid().optional(),
  isActive: z.boolean().optional(),
});
export type FeeStructureListQuery = z.infer<typeof FeeStructureListQuerySchema>;

export const FeeStructureListSchema = paginatedSchema(FeeStructureSchema);
export type FeeStructureList = z.infer<typeof FeeStructureListSchema>;

export const CreateFeeStructureSchema = z.strictObject({
  academicYearId: z.string().uuid(),
  classId: z.string().uuid().nullable().optional(),
  feeTypeId: z.string().uuid(),
  amount: MoneyStringSchema,
  frequency: feeFrequencySchema,
  dueDay: z.number().int().min(1).max(28).nullable().optional(),
  isActive: z.boolean().optional(),
});
export type CreateFeeStructureInput = z.infer<typeof CreateFeeStructureSchema>;

export const UpdateFeeStructureSchema = z.strictObject({
  amount: MoneyStringSchema.optional(),
  dueDay: z.number().int().min(1).max(28).nullable().optional(),
  isActive: z.boolean().optional(),
  version: z.number().int().min(1),
});
export type UpdateFeeStructureInput = z.infer<typeof UpdateFeeStructureSchema>;

// ---------------------------------------------------------------------------
// Invoices
// ---------------------------------------------------------------------------

export const InvoiceSchema = z.strictObject({
  id: z.string().uuid(),
  invoiceNo: z.string(),
  studentId: z.string().uuid(),
  studentCode: z.string(),
  studentName: z.string(),
  enrollmentId: z.string().uuid(),
  academicYearId: z.string().uuid(),
  academicYearName: z.string(),
  classId: z.string().uuid(),
  className: z.string(),
  sectionId: z.string().uuid().nullable(),
  sectionName: z.string().nullable(),
  feeTypeId: z.string().uuid(),
  feeTypeName: z.string(),
  feeStructureId: z.string().uuid().nullable(),
  description: z.string().nullable(),
  amountDue: z.string(),
  discount: z.string(),
  waiverReason: z.string().nullable(),
  dueDate: z.string(),
  status: invoiceStatusSchema,
  payable: z.string(),
  paid: z.string(),
  outstanding: z.string(),
  voidedAt: z.string().nullable(),
  voidReason: z.string().nullable(),
  createdByName: z.string(),
  version: z.number().int().min(1),
  createdAt: z.string(),
});
export type Invoice = z.infer<typeof InvoiceSchema>;

export const InvoiceSummarySchema = z.strictObject({
  amountDue: z.string(),
  discount: z.string(),
  paid: z.string(),
  outstanding: z.string(),
});
export type InvoiceSummary = z.infer<typeof InvoiceSummarySchema>;

export const InvoiceListSchema = paginatedSchema(InvoiceSchema).extend({
  summary: InvoiceSummarySchema,
});
export type InvoiceList = z.infer<typeof InvoiceListSchema>;

export const INVOICE_SORT_FIELDS = [
  "dueDate",
  "createdAt",
  "amountDue",
  "status",
  "invoiceNo",
] as const;
export const InvoiceListQuerySchema = PageQuerySchema(
  INVOICE_SORT_FIELDS,
).extend({
  academicYearId: z.string().uuid().optional(),
  classId: z.string().uuid().optional(),
  feeTypeId: z.string().uuid().optional(),
  status: invoiceStatusSchema.optional(),
  dueFrom: IsoDateSchema.optional(),
  dueTo: IsoDateSchema.optional(),
});
export type InvoiceListQuery = z.infer<typeof InvoiceListQuerySchema>;

export const CreateInvoiceSchema = z
  .strictObject({
    studentId: z.string().uuid(),
    enrollmentId: z.string().uuid().optional(),
    academicYearId: z.string().uuid().optional(),
    feeTypeId: z.string().uuid(),
    feeStructureId: z.string().uuid().nullable().optional(),
    description: z.string().trim().max(200).optional(),
    amountDue: MoneyStringSchema,
    discount: MoneyStringSchema.optional(),
    waiverReason: z.string().trim().max(200).optional(),
    dueDate: IsoDateSchema,
  })
  .superRefine((value, ctx) => {
    const discount = moneyCents(value.discount ?? "0");
    if (discount > moneyCents(value.amountDue)) {
      ctx.addIssue({
        code: "custom",
        path: ["discount"],
        message: "The discount cannot exceed the amount due.",
      });
    }
    if (discount > 0 && (value.waiverReason ?? "").trim() === "") {
      ctx.addIssue({
        code: "custom",
        path: ["waiverReason"],
        message: "Enter a reason for the discount or waiver.",
      });
    }
  });
export type CreateInvoiceInput = z.infer<typeof CreateInvoiceSchema>;

export const UpdateInvoiceSchema = z
  .strictObject({
    description: z.string().trim().max(200).nullable().optional(),
    amountDue: MoneyStringSchema.optional(),
    discount: MoneyStringSchema.optional(),
    waiverReason: z.string().trim().max(200).nullable().optional(),
    dueDate: IsoDateSchema.optional(),
    version: z.number().int().min(1),
  })
  .superRefine((value, ctx) => {
    if (
      value.amountDue !== undefined &&
      value.discount !== undefined &&
      moneyCents(value.discount) > moneyCents(value.amountDue)
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["discount"],
        message: "The discount cannot exceed the amount due.",
      });
    }
  });
export type UpdateInvoiceInput = z.infer<typeof UpdateInvoiceSchema>;

export const VoidInvoiceSchema = z.strictObject({
  reason: FeeReasonSchema,
});
export type VoidInvoiceInput = z.infer<typeof VoidInvoiceSchema>;

export const GenerateInvoicesSchema = z.strictObject({
  feeStructureId: z.string().uuid(),
  dueDate: IsoDateSchema,
  classId: z.string().uuid().optional(),
  sectionId: z.string().uuid().optional(),
  description: z.string().trim().max(200).optional(),
});
export type GenerateInvoicesInput = z.infer<typeof GenerateInvoicesSchema>;

export const GeneratePreviewStudentSchema = z.strictObject({
  studentId: z.string().uuid(),
  studentCode: z.string(),
  fullName: z.string(),
  enrollmentId: z.string().uuid(),
  className: z.string(),
  sectionName: z.string().nullable(),
  status: z.enum(["eligible", "already_invoiced"]),
});
export type GeneratePreviewStudent = z.infer<
  typeof GeneratePreviewStudentSchema
>;

export const GenerateInvoicesPreviewSchema = z.strictObject({
  feeStructureId: z.string().uuid(),
  feeTypeName: z.string(),
  amount: z.string(),
  dueDate: z.string(),
  className: z.string(),
  sectionName: z.string().nullable(),
  eligibleCount: z.number().int().min(0),
  alreadyInvoicedCount: z.number().int().min(0),
  students: z.array(GeneratePreviewStudentSchema),
});
export type GenerateInvoicesPreview = z.infer<
  typeof GenerateInvoicesPreviewSchema
>;

export const GenerateInvoicesResultSchema = z.strictObject({
  created: z.number().int().min(0),
  skipped: z.number().int().min(0),
  invoiceIds: z.array(z.string().uuid()),
});
export type GenerateInvoicesResult = z.infer<
  typeof GenerateInvoicesResultSchema
>;

// ---------------------------------------------------------------------------
// Payments
// ---------------------------------------------------------------------------

export const PaymentAllocationSchema = z.strictObject({
  id: z.string().uuid(),
  invoiceId: z.string().uuid(),
  invoiceNo: z.string(),
  amount: z.string(),
  reversedAt: z.string().nullable(),
});
export type PaymentAllocation = z.infer<typeof PaymentAllocationSchema>;

export const PaymentSchema = z.strictObject({
  id: z.string().uuid(),
  receiptNo: z.string(),
  studentId: z.string().uuid(),
  studentCode: z.string(),
  studentName: z.string(),
  amount: z.string(),
  method: paymentMethodSchema,
  reference: z.string().nullable(),
  paidOn: z.string(),
  status: paymentStatusSchema,
  recordedById: z.string().uuid(),
  recordedByName: z.string(),
  verifiedById: z.string().uuid().nullable(),
  verifiedByName: z.string().nullable(),
  verifiedAt: z.string().nullable(),
  selfVerifyOverride: z.boolean(),
  rejectedReason: z.string().nullable(),
  voidReason: z.string().nullable(),
  voidedAt: z.string().nullable(),
  unallocated: z.string(),
  allocations: z.array(PaymentAllocationSchema),
  version: z.number().int().min(1),
  createdAt: z.string(),
});
export type Payment = z.infer<typeof PaymentSchema>;

export const PAYMENT_SORT_FIELDS = [
  "paidOn",
  "amount",
  "status",
  "createdAt",
  "receiptNo",
] as const;
export const PaymentListQuerySchema = PageQuerySchema(
  PAYMENT_SORT_FIELDS,
).extend({
  status: paymentStatusSchema.optional(),
  method: paymentMethodSchema.optional(),
  studentId: z.string().uuid().optional(),
  dateFrom: IsoDateSchema.optional(),
  dateTo: IsoDateSchema.optional(),
});
export type PaymentListQuery = z.infer<typeof PaymentListQuerySchema>;

export const PaymentListSchema = paginatedSchema(PaymentSchema);
export type PaymentList = z.infer<typeof PaymentListSchema>;

export const RecordPaymentSchema = z.strictObject({
  studentId: z.string().uuid(),
  amount: MoneyStringSchema,
  method: paymentMethodSchema,
  reference: z.string().trim().max(100).optional(),
  paidOn: IsoDateSchema,
});
export type RecordPaymentInput = z.infer<typeof RecordPaymentSchema>;

export const AllocationInputSchema = z.strictObject({
  invoiceId: z.string().uuid(),
  amount: MoneyStringSchema,
});
export type AllocationInput = z.infer<typeof AllocationInputSchema>;

export const VerifyPaymentSchema = z.strictObject({
  /** Omitted -> auto-allocate oldest-first across the student's open invoices. */
  allocations: z.array(AllocationInputSchema).min(1).max(100).optional(),
});
export type VerifyPaymentInput = z.infer<typeof VerifyPaymentSchema>;

export const RejectPaymentSchema = z.strictObject({
  reason: FeeReasonSchema,
});
export type RejectPaymentInput = z.infer<typeof RejectPaymentSchema>;

export const VoidPaymentSchema = z.strictObject({
  reason: FeeReasonSchema,
});
export type VoidPaymentInput = z.infer<typeof VoidPaymentSchema>;
