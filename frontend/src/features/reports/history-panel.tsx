"use client";

import * as React from "react";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";
import { Download, FileSpreadsheet } from "lucide-react";
import type { ReportExport } from "@sms/contracts/reports";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { downloadReportExport, useReportExports } from "@/features/reports/api";
import { ApiError } from "@/lib/api/client";

const PAGE_SIZE = 10 as const;

const STATUS_VARIANT: Record<
  ReportExport["status"],
  "success" | "warning" | "danger" | "neutral"
> = {
  processing: "warning",
  ready: "success",
  failed: "danger",
  expired: "neutral",
};

export function ReportsHistory() {
  const t = useTranslations();
  const locale = useLocale();
  const [page, setPage] = React.useState(1);
  const [downloading, setDownloading] = React.useState<string | null>(null);

  const query = { page, pageSize: PAGE_SIZE };
  const exportsQuery = useReportExports(query);
  const data = exportsQuery.data;
  const items = data?.items ?? [];

  const format = new Intl.DateTimeFormat(locale === "bn" ? "bn-BD" : "en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
  });

  async function download(item: ReportExport): Promise<void> {
    setDownloading(item.id);
    try {
      await downloadReportExport(item.id);
    } catch (error) {
      const message =
        error instanceof ApiError && error.status === 403
          ? t("reports.export.forbidden")
          : t("reports.history.downloadFailed");
      toast.error(message);
    } finally {
      setDownloading(null);
    }
  }

  if (exportsQuery.isLoading) {
    return (
      <div className="flex flex-col gap-3">
        <Skeleton variant="row" />
        <Skeleton variant="row" />
        <Skeleton variant="row" />
      </div>
    );
  }

  if (exportsQuery.isError && data === undefined) {
    return (
      <ErrorState
        title={t("reports.history.errorTitle")}
        description={t("reports.history.description")}
        retryLabel={t("reports.history.retry")}
        onRetry={() => void exportsQuery.refetch()}
      />
    );
  }

  if (items.length === 0) {
    return (
      <EmptyState
        icon={<FileSpreadsheet className="size-8" />}
        title={t("reports.history.emptyTitle")}
        description={t("reports.history.emptyDescription")}
      />
    );
  }

  const total = data?.totalItems ?? 0;
  const totalPages = total === 0 ? 0 : Math.ceil(total / PAGE_SIZE);
  const from = (page - 1) * PAGE_SIZE + 1;
  const to = Math.min(total, page * PAGE_SIZE);

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-text-muted">
        {t("reports.history.description")}
      </p>
      <div className="overflow-x-auto rounded-lg border border-border">
        <table className="w-full border-collapse text-left text-sm">
          <thead className="bg-surface-2 text-xs uppercase tracking-wide text-text-muted">
            <tr>
              <th scope="col" className="px-3 py-2">
                {t("reports.history.reportType")}
              </th>
              <th scope="col" className="px-3 py-2">
                {t("reports.history.status")}
              </th>
              <th scope="col" className="px-3 py-2">
                {t("reports.history.rows")}
              </th>
              <th scope="col" className="px-3 py-2">
                {t("reports.history.createdAt")}
              </th>
              <th scope="col" className="px-3 py-2">
                {t("reports.history.expiresAt")}
              </th>
              <th scope="col" className="px-3 py-2">
                <span className="sr-only">{t("reports.history.download")}</span>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {items.map((item) => (
              <tr key={item.id}>
                <td className="px-3 py-2 font-medium text-text">
                  {t(`reports.cards.${item.reportType}`)}
                </td>
                <td className="px-3 py-2">
                  <StatusBadge variant={STATUS_VARIANT[item.status]}>
                    {t(`reports.history.statuses.${item.status}`)}
                  </StatusBadge>
                </td>
                <td className="px-3 py-2">{item.rowCount ?? "—"}</td>
                <td className="whitespace-nowrap px-3 py-2">
                  {format.format(new Date(item.createdAt))}
                </td>
                <td className="whitespace-nowrap px-3 py-2">
                  {item.expiresAt === null
                    ? "—"
                    : format.format(new Date(item.expiresAt))}
                </td>
                <td className="px-3 py-2 text-right">
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={!item.downloadAvailable}
                    loading={downloading === item.id}
                    onClick={() => void download(item)}
                  >
                    <Download aria-hidden="true" className="size-4" />
                    {t("reports.history.download")}
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-text-muted">
        <p aria-live="polite">
          {t("reports.history.showing", { from, to, total })}
        </p>
        {totalPages > 1 ? (
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              disabled={page <= 1}
              onClick={() => setPage(page - 1)}
            >
              {t("reports.history.previous")}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={page >= totalPages}
              onClick={() => setPage(page + 1)}
            >
              {t("reports.history.next")}
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
