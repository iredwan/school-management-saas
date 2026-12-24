"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { PaymentStatus } from "@sms/contracts/fees";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { TextField } from "@/components/ui/text-field";
import { ListPagination } from "@/features/academics/ui";
import {
  recordPayment,
  useFeesInvalidation,
  usePayments,
} from "@/features/fees/api";
import { useStudents } from "@/features/students/api";
import { ApiError } from "@/lib/api/client";

const PAGE_SIZE = 25 as const;
const METHODS = ["cash", "bank", "mobile"] as const;

function paymentVariant(
  status: PaymentStatus,
): "neutral" | "success" | "warning" | "danger" {
  if (status === "verified") return "success";
  if (status === "recorded") return "warning";
  if (status === "rejected" || status === "voided") return "danger";
  return "neutral";
}

function PaymentsView() {
  const t = useTranslations();
  const router = useRouter();
  const searchParams = useSearchParams();
  const invalidate = useFeesInvalidation();
  const studentsQuery = useStudents({ pageSize: 100 });
  const students = studentsQuery.data?.items ?? [];

  const page = Math.max(1, Number(searchParams.get("page") ?? "1") || 1);
  const search = searchParams.get("search") ?? "";
  const status = searchParams.get("status") ?? "";
  const method = searchParams.get("method") ?? "";
  const dateFrom = searchParams.get("dateFrom") ?? "";
  const dateTo = searchParams.get("dateTo") ?? "";
  const studentIdParam = searchParams.get("studentId") ?? "";
  const [searchInput, setSearchInput] = React.useState(search);

  function updateParams(patch: Record<string, string | undefined>): void {
    const params = new URLSearchParams(searchParams.toString());
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined || value === "") params.delete(key);
      else params.set(key, value);
    }
    const next = params.toString();
    router.replace(
      next === "" ? "/app/fees/payments" : `/app/fees/payments?${next}`,
    );
  }

  React.useEffect(() => {
    const timer = setTimeout(() => {
      if (searchInput !== search) {
        updateParams({ search: searchInput || undefined, page: undefined });
      }
    }, 300);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchInput]);

  const paymentsQuery = usePayments({
    page,
    pageSize: PAGE_SIZE,
    sortBy: "paidOn",
    sortOrder: "desc",
    ...(search === "" ? {} : { search }),
    ...(status === "" ? {} : { status: status as PaymentStatus }),
    ...(method === "" ? {} : { method: method as (typeof METHODS)[number] }),
    ...(dateFrom === "" ? {} : { dateFrom }),
    ...(dateTo === "" ? {} : { dateTo }),
    ...(studentIdParam === "" ? {} : { studentId: studentIdParam }),
  });
  const data = paymentsQuery.data;
  const items = data?.items ?? [];
  const total = data?.totalItems ?? 0;
  const hasFilters =
    search !== "" ||
    status !== "" ||
    method !== "" ||
    dateFrom !== "" ||
    dateTo !== "" ||
    studentIdParam !== "";

  const [open, setOpen] = React.useState(false);
  const [studentId, setStudentId] = React.useState("");
  const [amount, setAmount] = React.useState("");
  const [payMethod, setPayMethod] = React.useState<string>("cash");
  const [reference, setReference] = React.useState("");
  const [paidOn, setPaidOn] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function submit(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const created = await recordPayment(
        {
          studentId: studentId || studentIdParam || (students[0]?.id ?? ""),
          amount: amount.trim(),
          method: payMethod as (typeof METHODS)[number],
          ...(reference.trim() === "" ? {} : { reference: reference.trim() }),
          paidOn,
        },
        crypto.randomUUID(),
      );
      toast.success(t("fees.payments.recorded"));
      setOpen(false);
      setAmount("");
      setReference("");
      await invalidate();
      router.push(`/app/fees/payments/${created.id}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("fees.common.failed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-text">
            {t("fees.payments.title")}
          </h1>
          <p className="mt-1 text-text-muted">
            {t("fees.payments.description")}
          </p>
        </div>
        <Button type="button" onClick={() => setOpen(true)}>
          {t("fees.payments.recordPayment")}
        </Button>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <TextField
          id="payment-search"
          label={t("fees.payments.search")}
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
        />
        <Select
          id="payment-status"
          label={t("fees.payments.statusFilter")}
          value={status === "" ? "all" : status}
          onValueChange={(value) =>
            updateParams({
              status: value === "all" ? undefined : value,
              page: undefined,
            })
          }
          options={[
            { value: "all", label: t("fees.payments.allStatuses") },
            ...(["recorded", "verified", "rejected", "voided"] as const).map(
              (value) => ({
                value,
                label: t(`fees.paymentStatus.${value}`),
              }),
            ),
          ]}
        />
        <Select
          id="payment-method"
          label={t("fees.payments.methodFilter")}
          value={method === "" ? "all" : method}
          onValueChange={(value) =>
            updateParams({
              method: value === "all" ? undefined : value,
              page: undefined,
            })
          }
          options={[
            { value: "all", label: t("fees.payments.allMethods") },
            ...METHODS.map((value) => ({
              value,
              label: t(`fees.methods.${value}`),
            })),
          ]}
        />
        <TextField
          id="payment-date-from"
          label={t("fees.payments.dateFrom")}
          type="date"
          value={dateFrom}
          onChange={(e) =>
            updateParams({
              dateFrom: e.target.value || undefined,
              page: undefined,
            })
          }
        />
        <TextField
          id="payment-date-to"
          label={t("fees.payments.dateTo")}
          type="date"
          value={dateTo}
          onChange={(e) =>
            updateParams({
              dateTo: e.target.value || undefined,
              page: undefined,
            })
          }
        />
        {hasFilters ? (
          <div className="flex items-end">
            <Button
              type="button"
              variant="ghost"
              onClick={() => router.replace("/app/fees/payments")}
            >
              {t("fees.common.clearFilters")}
            </Button>
          </div>
        ) : null}
      </div>

      {paymentsQuery.isLoading ? (
        <div className="flex flex-col gap-2" aria-busy="true">
          <Skeleton variant="row" />
          <Skeleton variant="row" />
        </div>
      ) : paymentsQuery.isError ? (
        <ErrorState
          title={t("fees.payments.title")}
          description={t("fees.common.failed")}
          requestId={
            paymentsQuery.error instanceof ApiError
              ? paymentsQuery.error.requestId
              : undefined
          }
          retryLabel={t("common.retry")}
          onRetry={() => void paymentsQuery.refetch()}
        />
      ) : items.length === 0 ? (
        <EmptyState
          title={
            hasFilters ? t("fees.common.noResults") : t("fees.payments.empty")
          }
        />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border bg-surface">
          <table className="w-full text-sm">
            <caption className="sr-only">{t("fees.payments.title")}</caption>
            <thead className="bg-surface-2 text-left">
              <tr>
                <th scope="col" className="px-3 py-2">
                  {t("fees.payments.receiptNo")}
                </th>
                <th scope="col" className="px-3 py-2">
                  {t("fees.payments.student")}
                </th>
                <th scope="col" className="px-3 py-2 text-right">
                  {t("fees.payments.amount")}
                </th>
                <th scope="col" className="px-3 py-2">
                  {t("fees.payments.method")}
                </th>
                <th scope="col" className="px-3 py-2">
                  {t("fees.payments.status")}
                </th>
                <th scope="col" className="px-3 py-2">
                  {t("fees.payments.paidOn")}
                </th>
                <th scope="col" className="px-3 py-2">
                  {t("fees.payments.recordedBy")}
                </th>
                <th scope="col" className="px-3 py-2">
                  {t("fees.payments.verifiedBy")}
                </th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id} className="border-t border-border">
                  <td className="px-3 py-2">
                    <Link
                      href={`/app/fees/payments/${item.id}`}
                      className="font-medium text-primary hover:underline"
                    >
                      {item.receiptNo}
                    </Link>
                  </td>
                  <td className="px-3 py-2">
                    {item.studentName}
                    <span className="block text-xs text-text-muted">
                      {item.studentCode}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {item.amount}
                  </td>
                  <td className="px-3 py-2">
                    {t(`fees.methods.${item.method}`)}
                  </td>
                  <td className="px-3 py-2">
                    <StatusBadge variant={paymentVariant(item.status)}>
                      {t(`fees.paymentStatus.${item.status}`)}
                    </StatusBadge>
                  </td>
                  <td className="px-3 py-2">{item.paidOn}</td>
                  <td className="px-3 py-2">{item.recordedByName}</td>
                  <td className="px-3 py-2">{item.verifiedByName ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <ListPagination
        total={total}
        page={page}
        pageSize={PAGE_SIZE}
        hasFilters={hasFilters}
        onPrevious={() => updateParams({ page: String(page - 1) })}
        onNext={() => updateParams({ page: String(page + 1) })}
        labels={{
          showing: t("teachers.pagination.showing"),
          previous: t("teachers.pagination.previous"),
          next: t("teachers.pagination.next"),
        }}
      />

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          title={t("fees.payments.recordTitle")}
          closeLabel={t("common.close")}
        >
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => void submit(e)}
          >
            {error ? <Alert variant="danger">{error}</Alert> : null}
            <Select
              id="payment-student"
              label={t("fees.payments.selectStudent")}
              value={studentId || studentIdParam || (students[0]?.id ?? "")}
              onValueChange={setStudentId}
              options={students.map((student) => ({
                value: student.id,
                label: `${student.fullName} (${student.studentCode})`,
              }))}
            />
            <TextField
              id="payment-amount"
              label={t("fees.payments.amount")}
              inputMode="decimal"
              value={amount}
              required
              onChange={(e) => setAmount(e.target.value)}
            />
            <Select
              id="payment-method-field"
              label={t("fees.payments.method")}
              value={payMethod}
              onValueChange={setPayMethod}
              options={METHODS.map((value) => ({
                value,
                label: t(`fees.methods.${value}`),
              }))}
            />
            <TextField
              id="payment-reference"
              label={t("fees.payments.reference")}
              value={reference}
              onChange={(e) => setReference(e.target.value)}
            />
            <TextField
              id="payment-paid-on"
              label={t("fees.payments.paidOn")}
              type="date"
              value={paidOn}
              required
              onChange={(e) => setPaidOn(e.target.value)}
            />
            <div className="flex justify-end gap-3">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setOpen(false)}
              >
                {t("common.cancel")}
              </Button>
              <Button type="submit" loading={busy}>
                {t("fees.payments.save")}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function PaymentsPage() {
  return <PaymentsView />;
}
