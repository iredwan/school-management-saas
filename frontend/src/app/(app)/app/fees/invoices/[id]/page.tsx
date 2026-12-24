"use client";

import * as React from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button, buttonVariants } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { useInvoice, usePayments } from "@/features/fees/api";
import { ApiError } from "@/lib/api/client";

function InvoiceDetailView() {
  const t = useTranslations();
  const params = useParams<{ id: string }>();
  const invoiceId = params.id;
  const invoiceQuery = useInvoice(invoiceId);
  const invoice = invoiceQuery.data;
  const paymentsQuery = usePayments({
    ...(invoice === undefined ? {} : { studentId: invoice.studentId }),
    pageSize: 100,
  });

  if (invoiceQuery.isLoading) {
    return (
      <div className="flex flex-col gap-2" aria-busy="true">
        <Skeleton variant="text" />
        <Skeleton variant="card" />
      </div>
    );
  }
  if (invoiceQuery.isError || invoice === undefined) {
    return (
      <ErrorState
        title={t("fees.invoiceDetail.title")}
        description={t("fees.common.failed")}
        requestId={
          invoiceQuery.error instanceof ApiError
            ? invoiceQuery.error.requestId
            : undefined
        }
        retryLabel={t("common.retry")}
        onRetry={() => void invoiceQuery.refetch()}
      />
    );
  }

  const allocations = (paymentsQuery.data?.items ?? []).flatMap((payment) =>
    payment.allocations
      .filter((allocation) => allocation.invoiceId === invoice.id)
      .map((allocation) => ({
        paymentId: payment.id,
        receiptNo: payment.receiptNo,
        paidOn: payment.paidOn,
        amount: allocation.amount,
        status: payment.status,
      })),
  );

  const variant =
    invoice.status === "paid"
      ? "success"
      : invoice.status === "partially_paid"
        ? "warning"
        : invoice.status === "void"
          ? "danger"
          : "neutral";

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-4 print:hidden">
        <div>
          <Link
            href="/app/fees/invoices"
            className="text-sm text-primary hover:underline"
          >
            ← {t("fees.invoiceDetail.back")}
          </Link>
          <h1 className="mt-2 text-2xl font-bold text-text">
            {invoice.invoiceNo}
          </h1>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link
            href={`/app/fees/payments?studentId=${encodeURIComponent(invoice.studentId)}`}
            className={buttonVariants({ variant: "primary", size: "md" })}
          >
            {t("fees.invoiceDetail.recordPayment")}
          </Link>
          <Button
            type="button"
            variant="secondary"
            onClick={() => window.print()}
          >
            {t("fees.invoiceDetail.print")}
          </Button>
        </div>
      </div>

      <section className="rounded-lg border border-border bg-surface p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <h2 className="text-lg font-semibold text-text">
            {t("fees.invoiceDetail.details")}
          </h2>
          <StatusBadge variant={variant}>
            {t(`fees.invoiceStatus.${invoice.status}`)}
          </StatusBadge>
        </div>
        <dl className="mt-4 grid gap-4 sm:grid-cols-2">
          <div>
            <dt className="text-xs text-text-muted">
              {t("fees.invoiceDetail.student")}
            </dt>
            <dd className="text-text">
              {invoice.studentName}{" "}
              <span className="text-sm text-text-muted">
                ({invoice.studentCode})
              </span>
            </dd>
          </div>
          <div>
            <dt className="text-xs text-text-muted">
              {t("fees.invoiceDetail.feeType")}
            </dt>
            <dd className="text-text">{invoice.feeTypeName}</dd>
          </div>
          <div>
            <dt className="text-xs text-text-muted">
              {t("fees.invoiceDetail.description")}
            </dt>
            <dd className="text-text">{invoice.description ?? "—"}</dd>
          </div>
          <div>
            <dt className="text-xs text-text-muted">
              {t("fees.invoiceDetail.dueDate")}
            </dt>
            <dd className="text-text">{invoice.dueDate}</dd>
          </div>
          <div>
            <dt className="text-xs text-text-muted">
              {t("fees.invoices.amountDue")}
            </dt>
            <dd className="tabular-nums text-text">{invoice.amountDue}</dd>
          </div>
          <div>
            <dt className="text-xs text-text-muted">
              {t("fees.invoiceDetail.discount")}
            </dt>
            <dd className="tabular-nums text-text">
              {invoice.discount}
              {invoice.waiverReason ? ` — ${invoice.waiverReason}` : ""}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-text-muted">
              {t("fees.invoiceDetail.payable")}
            </dt>
            <dd className="tabular-nums text-text">{invoice.payable}</dd>
          </div>
          <div>
            <dt className="text-xs text-text-muted">
              {t("fees.invoiceDetail.paid")}
            </dt>
            <dd className="tabular-nums text-text">{invoice.paid}</dd>
          </div>
          <div>
            <dt className="text-xs text-text-muted">
              {t("fees.invoiceDetail.outstanding")}
            </dt>
            <dd className="text-lg font-semibold tabular-nums text-text">
              {invoice.outstanding}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-text-muted">
              {t("fees.invoiceDetail.createdAt")}
            </dt>
            <dd className="text-text">
              {invoice.createdAt.slice(0, 10)} · {invoice.createdByName}
            </dd>
          </div>
        </dl>
        {invoice.voidReason ? (
          <p className="mt-4 text-sm text-danger">{invoice.voidReason}</p>
        ) : null}
      </section>

      <section className="rounded-lg border border-border bg-surface p-6 print:hidden">
        <h2 className="text-lg font-semibold text-text">
          {t("fees.invoiceDetail.allocations")}
        </h2>
        {allocations.length === 0 ? (
          <p className="mt-3 text-sm text-text-muted">
            {t("fees.invoiceDetail.allocationsEmpty")}
          </p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-surface-2 text-left">
                <tr>
                  <th scope="col" className="px-3 py-2">
                    {t("fees.payments.receiptNo")}
                  </th>
                  <th scope="col" className="px-3 py-2">
                    {t("fees.payments.paidOn")}
                  </th>
                  <th scope="col" className="px-3 py-2 text-right">
                    {t("fees.paymentDetail.allocationAmount")}
                  </th>
                  <th scope="col" className="px-3 py-2">
                    {t("fees.payments.status")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {allocations.map((allocation) => (
                  <tr
                    key={`${allocation.paymentId}-${allocation.receiptNo}`}
                    className="border-t border-border"
                  >
                    <td className="px-3 py-2">
                      <Link
                        href={`/app/fees/payments/${allocation.paymentId}`}
                        className="text-primary hover:underline"
                      >
                        {allocation.receiptNo}
                      </Link>
                    </td>
                    <td className="px-3 py-2">{allocation.paidOn}</td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {allocation.amount}
                    </td>
                    <td className="px-3 py-2">
                      {t(`fees.paymentStatus.${allocation.status}`)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

export default function InvoiceDetailPage() {
  return <InvoiceDetailView />;
}
