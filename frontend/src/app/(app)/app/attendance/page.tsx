"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import type { AttendanceSession } from "@sms/contracts/attendance";
import { Button, buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { TextField } from "@/components/ui/text-field";
import { ListPagination } from "@/features/academics/ui";
import { useClasses, useSections } from "@/features/academics/api";
import { useAttendanceSessions } from "@/features/attendance/api";
import { useMe } from "@/features/auth/api";
import { ApiError } from "@/lib/api/client";

const PAGE_SIZE = 25;

function sessionStatusVariant(
  status: AttendanceSession["status"],
): "neutral" | "success" | "danger" {
  if (status === "finalized") return "success";
  if (status === "cancelled") return "danger";
  return "neutral";
}

function AttendanceListView() {
  const t = useTranslations();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { data: me } = useMe();
  const canWrite = me?.permissions.includes("attendance.write") === true;

  const page = Math.max(1, Number(searchParams.get("page") ?? "1") || 1);
  const dateFrom = searchParams.get("dateFrom") ?? "";
  const dateTo = searchParams.get("dateTo") ?? "";
  const classId = searchParams.get("classId") ?? "";
  const sectionId = searchParams.get("sectionId") ?? "";

  const classesQuery = useClasses({ pageSize: 100 });
  const sectionsQuery = useSections({ pageSize: 100 });

  function updateParams(patch: Record<string, string | undefined>): void {
    const params = new URLSearchParams(searchParams.toString());
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined || value === "") params.delete(key);
      else params.set(key, value);
    }
    const nextQuery = params.toString();
    router.replace(
      nextQuery === "" ? "/app/attendance" : `/app/attendance?${nextQuery}`,
    );
  }

  const sessionsQuery = useAttendanceSessions({
    page,
    pageSize: PAGE_SIZE,
    sortBy: "sessionDate",
    sortOrder: "desc",
    ...(dateFrom === "" ? {} : { dateFrom }),
    ...(dateTo === "" ? {} : { dateTo }),
    ...(classId === "" ? {} : { classId }),
    ...(sectionId === "" ? {} : { sectionId }),
  });

  const data = sessionsQuery.data;
  const items = data?.items ?? [];
  const total = data?.totalItems ?? 0;
  const hasFilters =
    dateFrom !== "" || dateTo !== "" || classId !== "" || sectionId !== "";

  const classOptions = [
    { value: "all", label: t("attendance.allClasses") },
    ...(classesQuery.data?.items ?? []).map((item) => ({
      value: item.id,
      label: item.name,
    })),
  ];
  const sectionOptions = [
    { value: "all", label: t("attendance.allSections") },
    ...(sectionsQuery.data?.items ?? [])
      .filter((section) => classId === "" || section.classId === classId)
      .map((section) => ({ value: section.id, label: section.name })),
  ];

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-text">
            {t("attendance.title")}
          </h1>
          <p className="mt-1 text-text-muted">
            {t("attendance.description")}
          </p>
        </div>
        {canWrite ? (
          <Link
            href="/app/attendance/take"
            className={buttonVariants({ size: "md" })}
          >
            {t("attendance.take")}
          </Link>
        ) : null}
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <TextField
          id="attendance-date-from"
          label={t("attendance.dateFrom")}
          type="date"
          value={dateFrom}
          onChange={(event) =>
            updateParams({
              dateFrom: event.target.value || undefined,
              page: undefined,
            })
          }
        />
        <TextField
          id="attendance-date-to"
          label={t("attendance.dateTo")}
          type="date"
          value={dateTo}
          onChange={(event) =>
            updateParams({
              dateTo: event.target.value || undefined,
              page: undefined,
            })
          }
        />
        <Select
          id="attendance-class"
          label={t("attendance.classFilter")}
          value={classId === "" ? "all" : classId}
          onValueChange={(value) =>
            updateParams({
              classId: value === "all" ? undefined : value,
              sectionId: undefined,
              page: undefined,
            })
          }
          options={classOptions}
        />
        <Select
          id="attendance-section"
          label={t("attendance.sectionFilter")}
          value={sectionId === "" ? "all" : sectionId}
          onValueChange={(value) =>
            updateParams({
              sectionId: value === "all" ? undefined : value,
              page: undefined,
            })
          }
          options={sectionOptions}
        />
      </div>

      {sessionsQuery.isLoading ? (
        <div className="flex flex-col gap-2" aria-busy="true">
          <Skeleton variant="text" />
          <Skeleton variant="row" />
          <Skeleton variant="row" />
        </div>
      ) : sessionsQuery.isError ? (
        <ErrorState
          title={t("attendance.title")}
          description={t("attendance.error")}
          requestId={
            sessionsQuery.error instanceof ApiError
              ? sessionsQuery.error.requestId
              : undefined
          }
          retryLabel={t("common.retry")}
          onRetry={() => void sessionsQuery.refetch()}
        />
      ) : items.length === 0 ? (
        <EmptyState
          title={
            hasFilters
              ? t("attendance.noResults")
              : t("attendance.emptyTitle")
          }
          description={
            hasFilters ? undefined : t("attendance.emptyDescription")
          }
          action={
            hasFilters ? (
              <Button
                variant="secondary"
                onClick={() =>
                  updateParams({
                    dateFrom: undefined,
                    dateTo: undefined,
                    classId: undefined,
                    sectionId: undefined,
                    page: undefined,
                  })
                }
              >
                {t("attendance.clearFilters")}
              </Button>
            ) : canWrite ? (
              <Link
                href="/app/attendance/take"
                className={buttonVariants({ size: "md" })}
              >
                {t("attendance.take")}
              </Link>
            ) : undefined
          }
        />
      ) : (
        <>
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">{t("attendance.title")}</caption>
              <thead className="bg-surface-2 text-text-muted">
                <tr>
                  <th scope="col" className="px-4 py-2 font-medium">
                    {t("attendance.columns.date")}
                  </th>
                  <th scope="col" className="px-4 py-2 font-medium">
                    {t("attendance.columns.class")}
                  </th>
                  <th scope="col" className="px-4 py-2 font-medium">
                    {t("attendance.columns.section")}
                  </th>
                  <th scope="col" className="px-4 py-2 font-medium">
                    {t("attendance.columns.subject")}
                  </th>
                  <th scope="col" className="px-4 py-2 font-medium">
                    {t("attendance.columns.status")}
                  </th>
                  <th scope="col" className="px-4 py-2 font-medium">
                    {t("attendance.columns.counts")}
                  </th>
                  <th scope="col" className="px-4 py-2 font-medium">
                    {t("attendance.columns.takenBy")}
                  </th>
                  <th scope="col" className="px-4 py-2 text-right font-medium">
                    {t("attendance.columns.actions")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {items.map((session) => (
                  <tr
                    key={session.id}
                    className="border-t border-border align-middle"
                  >
                    <th scope="row" className="px-4 py-2 font-medium text-text">
                      {session.sessionDate}
                    </th>
                    <td className="px-4 py-2 text-text-muted">
                      {session.className}
                    </td>
                    <td className="px-4 py-2 text-text-muted">
                      {session.sectionName}
                    </td>
                    <td className="px-4 py-2 text-text-muted">
                      {session.subjectName ?? t("attendance.subjectNone")}
                      {session.periodNo === null
                        ? ""
                        : ` · ${t("attendance.period", { period: session.periodNo })}`}
                    </td>
                    <td className="px-4 py-2">
                      <StatusBadge variant={sessionStatusVariant(session.status)}>
                        {t(`attendance.status.${session.status}`)}
                      </StatusBadge>
                    </td>
                    <td className="px-4 py-2 font-variant-numeric tabular-nums text-text-muted">
                      {session.counts.present} / {session.counts.absent} /{" "}
                      {session.counts.late} / {session.counts.excused}
                    </td>
                    <td className="px-4 py-2 text-text-muted">
                      {session.takenByName}
                    </td>
                    <td className="px-4 py-2 text-right">
                      <Link
                        href={`/app/attendance/sessions/${session.id}`}
                        className={buttonVariants({
                          size: "sm",
                          variant: "ghost",
                        })}
                      >
                        {t("attendance.view")}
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
              showing: t("teachers.pagination.showing"),
              previous: t("teachers.pagination.previous"),
              next: t("teachers.pagination.next"),
            }}
          />
        </>
      )}
    </div>
  );
}

export default function AttendancePage() {
  return (
    <React.Suspense fallback={null}>
      <AttendanceListView />
    </React.Suspense>
  );
}
