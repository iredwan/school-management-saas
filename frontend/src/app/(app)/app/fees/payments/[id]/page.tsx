"use client";

import * as React from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { PaymentStatus } from "@sms/contracts/fees";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { ErrorState } from "@/components/ui/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { TextField } from "@/components/ui/text-field";
import { useMe } from "@/features/auth/api";
import {
  rejectPayment,
  useFeesInvalidation,
  usePayment,
  verifyPayment,
  voidPayment,
} from "@/features/fees/api";
import { useSchool, useSettings } from "@/features/schools/api";
import { ApiError } from "@/lib/api/client";

function statusVariant(
  status: PaymentStatus,
): "neutral" | "success" | "warning" | "danger" {
  if (status === "verified") return "success";
  if (status === "recorded") return "warning";
  if (status === "rejected" || status === "voided") return "danger";
  return "neutral";
}

function PaymentDetailView() {
  const t = useTranslations();
  const params = useParams<{ id: string }>();
  const paymentId = params.id;
  const invalidate = useFeesInvalidation();
  const paymentQuery = usePayment(paymentId);
  const { data: me } = useMe();
  const { data: school } = useSchool();
  const { data: settings } = useSettings();

  const [verifyOpen, setVerifyOpen] = React.useState(false);
  const [rejectOpen, setRejectOpen] = React.useState(false);
  const [voidOpen, setVoidOpen] = React.useState(false);
  const [reason, setReason] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  if (paymentQuery.isLoading) {
    return (
      <div className="flex flex-col gap-2" aria-busy="true">
        <Skeleton variant="text" />
        <Skeleton variant="card" />
      </div>
    );
  }
  if (paymentQuery.isError || paymentQuery.data === undefined) {
    return (
      <ErrorState
        title={t("fees.paymentDetail.title")}
        description={t("fees.common.failed")}
        requestId={
          paymentQuery.error instanceof ApiError
            ? paymentQuery.error.requestId
            : undefined
        }
        retryLabel={t("common.retry")}
        onRetry={() => void paymentQuery.refetch()}
      />
    );
  }
  const payment = paymentQuery.data;
  const isRecorder = me?.user.id === payment.recordedById;
  const selfVerifyBlocked =
    isRecorder && settings?.allowPaymentSelfVerify !== true;

  async function refresh(): Promise<void> {
    await invalidate();
    await paymentQuery.refetch();
  }

  async function doVerify(): Promise<void> {
    setBusy(true);
    try {
      await verifyPayment(payment.id);
      toast.success(t("fees.paymentDetail.verifiedToast"));
      setVerifyOpen(false);
      await refresh();
    } catch (error) {
      toast.error(
        error instanceof ApiError ? error.message : t("fees.common.failed"),
      );
    } finally {
      setBusy(false);
    }
  }

  async function doReject(): Promise<void> {
    setBusy(true);
    try {
      await rejectPayment(payment.id, reason.trim());
      toast.success(t("fees.paymentDetail.rejectedToast"));
      setRejectOpen(false);
      setReason("");
      await refresh();
    } catch (error) {
      toast.error(
        error instanceof ApiError ? error.message : t("fees.common.failed"),
      );
    } finally {
      setBusy(false);
    }
  }

  async function doVoid(): Promise<void> {
    setBusy(true);
    try {
      await voidPayment(payment.id, reason.trim());
      toast.success(t("fees.paymentDetail.voidedToast"));
      setVoidOpen(false);
      setReason("");
      await refresh();
    } catch (error) {
      toast.error(
        error instanceof ApiError ? error.message : t("fees.common.failed"),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-4 print:hidden">
        <div>
          <Link
            href="/app/fees/payments"
            className="text-sm text-primary hover:underline"
          >
            ← {t("fees.paymentDetail.back")}
          </Link>
          <h1 className="mt-2 text-2xl font-bold text-text">
            {payment.receiptNo}
          </h1>
        </div>
        <div className="flex flex-wrap gap-2">
          {payment.status === "recorded" ? (
            <>
              <Button
                type="button"
                disabled={selfVerifyBlocked}
                title={
                  selfVerifyBlocked
                    ? t("fees.paymentDetail.selfVerifyBlocked")
                    : undefined
                }
                onClick={() => setVerifyOpen(true)}
              >
                {t("fees.paymentDetail.verify")}
              </Button>
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setReason("");
                  setRejectOpen(true);
                }}
              >
                {t("fees.paymentDetail.reject")}
              </Button>
            </>
          ) : null}
          {payment.status === "verified" ? (
            <Button
              type="button"
              variant="danger"
              onClick={() => {
                setReason("");
                setVoidOpen(true);
              }}
            >
              {t("fees.paymentDetail.voidPayment")}
            </Button>
          ) : null}
          <Button
            type="button"
            variant="secondary"
            onClick={() => window.print()}
          >
            {t("fees.paymentDetail.print")}
          </Button>
        </div>
      </div>

      <section className="rounded-lg border border-border bg-surface p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-text">
              {t("fees.paymentDetail.receipt")}
            </h2>
            <p className="text-sm text-text-muted">{school?.name ?? ""}</p>
          </div>
          <StatusBadge variant={statusVariant(payment.status)}>
            {t(`fees.paymentStatus.${payment.status}`)}
          </StatusBadge>
        </div>
        {selfVerifyBlocked && payment.status === "recorded" ? (
          <p className="mt-3 text-sm text-warning">
            {t("fees.paymentDetail.selfVerifyBlocked")}
          </p>
        ) : null}
        <dl className="mt-4 grid gap-4 sm:grid-cols-2">
          <div>
            <dt className="text-xs text-text-muted">
              {t("fees.paymentDetail.receiptNo")}
            </dt>
            <dd className="font-medium text-text">{payment.receiptNo}</dd>
          </div>
          <div>
            <dt className="text-xs text-text-muted">
              {t("fees.paymentDetail.student")}
            </dt>
            <dd className="text-text">
              {payment.studentName}{" "}
              <span className="text-sm text-text-muted">
                ({payment.studentCode})
              </span>
            </dd>
          </div>
          <div>
            <dt className="text-xs text-text-muted">
              {t("fees.paymentDetail.amount")}
            </dt>
            <dd className="text-lg font-semibold tabular-nums text-text">
              {payment.amount}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-text-muted">
              {t("fees.paymentDetail.method")}
            </dt>
            <dd className="text-text">{t(`fees.methods.${payment.method}`)}</dd>
          </div>
          <div>
            <dt className="text-xs text-text-muted">
              {t("fees.paymentDetail.reference")}
            </dt>
            <dd className="text-text">{payment.reference ?? "—"}</dd>
          </div>
          <div>
            <dt className="text-xs text-text-muted">
              {t("fees.paymentDetail.paidOn")}
            </dt>
            <dd className="text-text">{payment.paidOn}</dd>
          </div>
          <div>
            <dt className="text-xs text-text-muted">
              {t("fees.paymentDetail.recordedBy")}
            </dt>
            <dd className="text-text">{payment.recordedByName}</dd>
          </div>
          <div>
            <dt className="text-xs text-text-muted">
              {t("fees.paymentDetail.verifiedBy")}
            </dt>
            <dd className="text-text">
              {payment.verifiedByName ?? "—"}
              {payment.selfVerifyOverride
                ? ` (${t("fees.paymentDetail.selfOverride")})`
                : ""}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-text-muted">
              {t("fees.paymentDetail.unallocated")}
            </dt>
            <dd className="tabular-nums text-text">{payment.unallocated}</dd>
          </div>
          {payment.rejectedReason ? (
            <div>
              <dt className="text-xs text-text-muted">
                {t("fees.paymentDetail.rejectedReason")}
              </dt>
              <dd className="text-text">{payment.rejectedReason}</dd>
            </div>
          ) : null}
          {payment.voidReason ? (
            <div>
              <dt className="text-xs text-text-muted">
                {t("fees.paymentDetail.voidReason")}
              </dt>
              <dd className="text-text">{payment.voidReason}</dd>
            </div>
          ) : null}
        </dl>
      </section>

      <section className="rounded-lg border border-border bg-surface p-6 print:hidden">
        <h2 className="text-lg font-semibold text-text">
          {t("fees.paymentDetail.allocations")}
        </h2>
        {payment.allocations.length === 0 ? (
          <p className="mt-3 text-sm text-text-muted">
            {t("fees.paymentDetail.allocationsEmpty")}
          </p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-surface-2 text-left">
                <tr>
                  <th scope="col" className="px-3 py-2">
                    {t("fees.paymentDetail.invoice")}
                  </th>
                  <th scope="col" className="px-3 py-2 text-right">
                    {t("fees.paymentDetail.allocationAmount")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {payment.allocations.map((allocation) => (
                  <tr key={allocation.id} className="border-t border-border">
                    <td className="px-3 py-2">
                      <Link
                        href={`/app/fees/invoices/${allocation.invoiceId}`}
                        className="text-primary hover:underline"
                      >
                        {allocation.invoiceNo}
                      </Link>
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {allocation.amount}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <Dialog open={verifyOpen} onOpenChange={setVerifyOpen}>
        <DialogContent
          title={t("fees.paymentDetail.verifyTitle")}
          description={t("fees.paymentDetail.verifyHint")}
          closeLabel={t("common.close")}
        >
          <div className="flex justify-end gap-3">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setVerifyOpen(false)}
            >
              {t("common.cancel")}
            </Button>
            <Button
              type="button"
              loading={busy}
              onClick={() => void doVerify()}
            >
              {t("fees.paymentDetail.verify")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={rejectOpen} onOpenChange={setRejectOpen}>
        <DialogContent
          title={t("fees.paymentDetail.rejectTitle")}
          closeLabel={t("common.close")}
        >
          <div className="flex flex-col gap-4">
            <TextField
              id="reject-reason"
              label={t("fees.paymentDetail.reason")}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
            <div className="flex justify-end gap-3">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setRejectOpen(false)}
              >
                {t("common.cancel")}
              </Button>
              <Button
                type="button"
                variant="danger"
                loading={busy}
                disabled={reason.trim().length < 3}
                onClick={() => void doReject()}
              >
                {t("fees.paymentDetail.reject")}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={voidOpen} onOpenChange={setVoidOpen}>
        <DialogContent
          title={t("fees.paymentDetail.voidTitle")}
          description={
            payment.allocations.length > 0
              ? payment.allocations
                  .map((allocation) => allocation.invoiceNo)
                  .join(", ")
              : undefined
          }
          closeLabel={t("common.close")}
        >
          <div className="flex flex-col gap-4">
            <TextField
              id="void-payment-reason"
              label={t("fees.paymentDetail.reason")}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
            <div className="flex justify-end gap-3">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setVoidOpen(false)}
              >
                {t("common.cancel")}
              </Button>
              <Button
                type="button"
                variant="danger"
                loading={busy}
                disabled={reason.trim().length < 3}
                onClick={() => void doVoid()}
              >
                {t("fees.paymentDetail.voidPayment")}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function PaymentDetailPage() {
  return <PaymentDetailView />;
}
