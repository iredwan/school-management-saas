"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { TextField } from "@/components/ui/text-field";
import { ListPagination } from "@/features/academics/ui";
import { useAdmissions } from "@/features/admissions/api";
import { ApiError } from "@/lib/api/client";

const PAGE_SIZE = 25;

const STATUSES = [
  "draft",
  "submitted",
  "under_review",
  "approved",
  "rejected",
] as const;

function statusVariant(
  status: string,
): "neutral" | "info" | "warning" | "success" | "danger" {
  if (status === "approved") return "success";
  if (status === "rejected") return "danger";
  if (status === "under_review") return "warning";
  if (status === "submitted") return "info";
  return "neutral";
}

function AdmissionsView() {
  const t = useTranslations();
  const router = useRouter();
  const searchParams = useSearchParams();
  const page = Math.max(1, Number(searchParams.get("page") ?? "1") || 1);
  const searchParam = searchParams.get("search") ?? "";
  const statusParam = searchParams.get("status") ?? "";
  const [searchInput, setSearchInput] = React.useState(searchParam);

  function updateParams(patch: Record<string, string | undefined>): void {
    const params = new URLSearchParams(searchParams.toString());
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined || value === "") params.delete(key);
      else params.set(key, value);
    }
    const nextQuery = params.toString();
    router.replace(
      nextQuery === "" ? "/app/admissions" : `/app/admissions?${nextQuery}`,
    );
  }

  React.useEffect(() => {
    const trimmed = searchInput.trim();
    if (trimmed === searchParam) return;
    const handle = setTimeout(() => {
      if (trimmed.length === 0) {
        updateParams({ search: undefined, page: undefined });
      } else if (trimmed.length >= 2) {
        updateParams({ search: trimmed, page: undefined });
      }
    }, 300);
    return () => clearTimeout(handle);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchInput]);

  const query = useAdmissions({
    page,
    pageSize: PAGE_SIZE,
    ...(searchParam === "" ? {} : { search: searchParam }),
    ...(statusParam === "" ? {} : { status: statusParam as "draft" }),
  });

  const items = query.data?.items ?? [];
  const total = query.data?.totalItems ?? 0;
  const hasFilters = searchParam !== "" || statusParam !== "";

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-text">
            {t("admissions.title")}
          </h1>
          <p className="mt-1 text-text-muted">{t("admissions.description")}</p>
        </div>
        <Link
          href="/app/admissions/new"
          className={buttonVariants({ size: "md" })}
        >
          {t("admissions.new")}
        </Link>
      </div>

      <TextField
        id="admission-search"
        label={t("admissions.search")}
        placeholder={t("admissions.searchPlaceholder")}
        value={searchInput}
        onChange={(event) => setSearchInput(event.target.value)}
        type="search"
      />

      <div
        role="group"
        aria-label={t("admissions.statusFilter")}
        className="flex flex-wrap gap-2"
      >
        <button
          type="button"
          aria-pressed={statusParam === ""}
          className={
            statusParam === ""
              ? "rounded-full bg-primary px-3 py-1 text-sm text-on-primary"
              : "rounded-full border border-border-strong px-3 py-1 text-sm text-text"
          }
          onClick={() => updateParams({ status: undefined, page: undefined })}
        >
          {t("admissions.status.all")}
        </button>
        {STATUSES.map((status) => (
          <button
            key={status}
            type="button"
            aria-pressed={statusParam === status}
            className={
              statusParam === status
                ? "rounded-full bg-primary px-3 py-1 text-sm text-on-primary"
                : "rounded-full border border-border-strong px-3 py-1 text-sm text-text"
            }
            onClick={() => updateParams({ status, page: undefined })}
          >
            {t(`admissions.status.${status}`)}
          </button>
        ))}
      </div>

      {query.isLoading ? (
        <div className="flex flex-col gap-2" aria-busy="true">
          <Skeleton variant="text" />
          <Skeleton variant="row" />
          <Skeleton variant="row" />
        </div>
      ) : query.isError ? (
        <ErrorState
          title={t("admissions.title")}
          description={t("admissions.error")}
          requestId={
            query.error instanceof ApiError ? query.error.requestId : undefined
          }
          retryLabel={t("common.retry")}
          onRetry={() => void query.refetch()}
        />
      ) : items.length === 0 ? (
        <EmptyState
          title={
            hasFilters ? t("admissions.noResults") : t("admissions.emptyTitle")
          }
          description={
            hasFilters ? undefined : t("admissions.emptyDescription")
          }
          action={
            hasFilters ? (
              <button
                type="button"
                className="text-sm text-primary underline"
                onClick={() => {
                  setSearchInput("");
                  updateParams({
                    search: undefined,
                    status: undefined,
                    page: undefined,
                  });
                }}
              >
                {t("admissions.clearFilters")}
              </button>
            ) : (
              <Link
                href="/app/admissions/new"
                className={buttonVariants({ size: "md" })}
              >
                {t("admissions.new")}
              </Link>
            )
          }
        />
      ) : (
        <>
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">{t("admissions.title")}</caption>
              <thead className="bg-surface-2 text-text-muted">
                <tr>
                  <th scope="col" className="px-4 py-2 font-medium">
                    {t("admissions.columns.applicationNo")}
                  </th>
                  <th scope="col" className="px-4 py-2 font-medium">
                    {t("admissions.columns.applicant")}
                  </th>
                  <th scope="col" className="px-4 py-2 font-medium">
                    {t("admissions.columns.target")}
                  </th>
                  <th scope="col" className="px-4 py-2 font-medium">
                    {t("admissions.columns.guardianPhone")}
                  </th>
                  <th scope="col" className="px-4 py-2 font-medium">
                    {t("admissions.columns.status")}
                  </th>
                  <th scope="col" className="px-4 py-2 text-right font-medium">
                    {t("admissions.columns.actions")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {items.map((application) => (
                  <tr
                    key={application.id}
                    className="border-t border-border align-middle"
                  >
                    <td className="px-4 py-2 font-mono text-text-muted">
                      {application.applicationNo}
                    </td>
                    <th scope="row" className="px-4 py-2 font-medium text-text">
                      {application.applicantName}
                    </th>
                    <td className="px-4 py-2 text-text-muted">
                      {application.targetClassName} ·{" "}
                      {application.targetAcademicYearName}
                    </td>
                    <td className="px-4 py-2 text-text-muted">
                      {application.guardianPhone}
                    </td>
                    <td className="px-4 py-2">
                      <StatusBadge variant={statusVariant(application.status)}>
                        {t(`admissions.status.${application.status}`)}
                      </StatusBadge>
                    </td>
                    <td className="px-4 py-2 text-right">
                      <Link
                        href={`/app/admissions/${application.id}`}
                        className={buttonVariants({
                          size: "sm",
                          variant: "ghost",
                        })}
                      >
                        {t("admissions.open")}
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ListPagination
            total={total}
            page={page}
            pageSize={PAGE_SIZE}
            hasFilters={hasFilters}
            onPrevious={() => updateParams({ page: String(page - 1) })}
            onNext={() => updateParams({ page: String(page + 1) })}
            labels={{
              showing: t("admissions.pagination.showing"),
              previous: t("admissions.pagination.previous"),
              next: t("admissions.pagination.next"),
            }}
          />
        </>
      )}
    </div>
  );
}

export default function AdmissionsPage() {
  return (
    <React.Suspense fallback={null}>
      <AdmissionsView />
    </React.Suspense>
  );
}
