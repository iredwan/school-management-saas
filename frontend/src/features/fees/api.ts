"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  FeeStructureListSchema,
  FeeStructureSchema,
  FeeTypeListSchema,
  FeeTypeSchema,
  GenerateInvoicesPreviewSchema,
  GenerateInvoicesResultSchema,
  InvoiceListSchema,
  InvoiceSchema,
  PaymentListSchema,
  PaymentSchema,
  type CreateFeeStructureInput,
  type CreateFeeTypeInput,
  type CreateInvoiceInput,
  type FeeStructure,
  type FeeStructureList,
  type FeeStructureListQuery,
  type FeeType,
  type FeeTypeList,
  type FeeTypeListQuery,
  type GenerateInvoicesInput,
  type GenerateInvoicesPreview,
  type GenerateInvoicesResult,
  type Invoice,
  type InvoiceList,
  type InvoiceListQuery,
  type Payment,
  type PaymentList,
  type PaymentListQuery,
  type RecordPaymentInput,
  type UpdateFeeStructureInput,
  type UpdateFeeTypeInput,
  type UpdateInvoiceInput,
} from "@sms/contracts/fees";
import { apiRequest } from "@/lib/api/client";
import { queryKeys } from "@/lib/query-keys";

function toQueryString(params: Record<string, string | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") search.set(key, value);
  }
  const encoded = search.toString();
  return encoded === "" ? "" : `?${encoded}`;
}

function queryString(query: object): string {
  const params: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null) params[key] = String(value);
  }
  return toQueryString(params);
}

export function useFeeTypes(query: Partial<FeeTypeListQuery> = {}) {
  return useQuery<FeeTypeList>({
    queryKey: queryKeys.feeTypes(query),
    queryFn: () =>
      apiRequest<FeeTypeList>(`/fee-types${queryString(query)}`, {
        schema: FeeTypeListSchema,
      }),
    staleTime: 30_000,
  });
}

export function createFeeType(input: CreateFeeTypeInput): Promise<FeeType> {
  return apiRequest<FeeType>("/fee-types", {
    method: "POST",
    body: input,
    schema: FeeTypeSchema,
  });
}

export function updateFeeType(
  id: string,
  input: UpdateFeeTypeInput,
): Promise<FeeType> {
  return apiRequest<FeeType>(`/fee-types/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: input,
    schema: FeeTypeSchema,
  });
}

export function useFeeStructures(query: Partial<FeeStructureListQuery> = {}) {
  return useQuery<FeeStructureList>({
    queryKey: queryKeys.feeStructures(query),
    queryFn: () =>
      apiRequest<FeeStructureList>(`/fee-structures${queryString(query)}`, {
        schema: FeeStructureListSchema,
      }),
    staleTime: 30_000,
  });
}

export function createFeeStructure(
  input: CreateFeeStructureInput,
): Promise<FeeStructure> {
  return apiRequest<FeeStructure>("/fee-structures", {
    method: "POST",
    body: input,
    schema: FeeStructureSchema,
  });
}

export function updateFeeStructure(
  id: string,
  input: UpdateFeeStructureInput,
): Promise<FeeStructure> {
  return apiRequest<FeeStructure>(`/fee-structures/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: input,
    schema: FeeStructureSchema,
  });
}

export function useInvoices(query: Partial<InvoiceListQuery> = {}) {
  return useQuery<InvoiceList>({
    queryKey: queryKeys.invoices(query),
    queryFn: () =>
      apiRequest<InvoiceList>(`/invoices${queryString(query)}`, {
        schema: InvoiceListSchema,
      }),
    staleTime: 30_000,
  });
}

export function useInvoice(id: string | undefined) {
  return useQuery<Invoice>({
    queryKey: queryKeys.invoice(id ?? ""),
    queryFn: () =>
      apiRequest<Invoice>(`/invoices/${encodeURIComponent(id ?? "")}`, {
        schema: InvoiceSchema,
      }),
    enabled: id !== undefined && id !== "",
    staleTime: 30_000,
  });
}

export function createInvoice(input: CreateInvoiceInput): Promise<Invoice> {
  return apiRequest<Invoice>("/invoices", {
    method: "POST",
    body: input,
    schema: InvoiceSchema,
  });
}

export function updateInvoice(
  id: string,
  input: UpdateInvoiceInput,
): Promise<Invoice> {
  return apiRequest<Invoice>(`/invoices/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: input,
    schema: InvoiceSchema,
  });
}

export function voidInvoice(id: string, reason: string): Promise<Invoice> {
  return apiRequest<Invoice>(`/invoices/${encodeURIComponent(id)}/void`, {
    method: "POST",
    body: { reason },
    schema: InvoiceSchema,
  });
}

export function previewInvoiceGeneration(
  input: GenerateInvoicesInput,
): Promise<GenerateInvoicesPreview> {
  return apiRequest<GenerateInvoicesPreview>("/invoices/generate/preview", {
    method: "POST",
    body: input,
    schema: GenerateInvoicesPreviewSchema,
  });
}

export function generateInvoices(
  input: GenerateInvoicesInput,
  idempotencyKey: string,
): Promise<GenerateInvoicesResult> {
  return apiRequest<GenerateInvoicesResult>("/invoices/generate", {
    method: "POST",
    body: input,
    idempotencyKey,
    schema: GenerateInvoicesResultSchema,
  });
}

export function usePayments(query: Partial<PaymentListQuery> = {}) {
  return useQuery<PaymentList>({
    queryKey: queryKeys.payments(query),
    queryFn: () =>
      apiRequest<PaymentList>(`/payments${queryString(query)}`, {
        schema: PaymentListSchema,
      }),
    staleTime: 30_000,
  });
}

export function usePayment(id: string | undefined) {
  return useQuery<Payment>({
    queryKey: queryKeys.payment(id ?? ""),
    queryFn: () =>
      apiRequest<Payment>(`/payments/${encodeURIComponent(id ?? "")}`, {
        schema: PaymentSchema,
      }),
    enabled: id !== undefined && id !== "",
    staleTime: 30_000,
  });
}

export function recordPayment(
  input: RecordPaymentInput,
  idempotencyKey: string,
): Promise<Payment> {
  return apiRequest<Payment>("/payments", {
    method: "POST",
    body: input,
    idempotencyKey,
    schema: PaymentSchema,
  });
}

export function verifyPayment(
  id: string,
  allocations?: { invoiceId: string; amount: string }[],
): Promise<Payment> {
  return apiRequest<Payment>(`/payments/${encodeURIComponent(id)}/verify`, {
    method: "POST",
    body: allocations === undefined ? {} : { allocations },
    schema: PaymentSchema,
  });
}

export function rejectPayment(id: string, reason: string): Promise<Payment> {
  return apiRequest<Payment>(`/payments/${encodeURIComponent(id)}/reject`, {
    method: "POST",
    body: { reason },
    schema: PaymentSchema,
  });
}

export function voidPayment(id: string, reason: string): Promise<Payment> {
  return apiRequest<Payment>(`/payments/${encodeURIComponent(id)}/void`, {
    method: "POST",
    body: { reason },
    schema: PaymentSchema,
  });
}

export function useFeesInvalidation(): () => Promise<void> {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: ["fees"] });
}
