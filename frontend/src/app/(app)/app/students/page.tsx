"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { StudentListItem } from "@sms/contracts/students";
import { Avatar } from "@/components/ui/avatar";
import { Button, buttonVariants } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { TextField } from "@/components/ui/text-field";
import { useMe } from "@/features/auth/api";
import { ListPagination } from "@/features/academics/ui";
import {
  setStudentActive,
  useStudents,
  useStudentsInvalidation,
} from "@/features/students/api";
import { ApiError } from "@/lib/api/client";

const PAGE_SIZE = 25;

const STATUS_OPTIONS = [
  { value: "all", labelKey: "all" },
  { value: "active", labelKey: "active" },
  { value: "inactive", labelKey: "inactive" },
  { value: "graduated", labelKey: "graduated" },
  { value: "transferred", labelKey: "transferred" },
] as const;

function statusVariant(status: string): "success" | "neutral" | "info" {
  if (status === "active") return "success";
  if (status === "inactive") return "neutral";
  return "info";
}

function StudentsView() {
  const t = useTranslations();
  const router = useRouter();
  const searchParams = useSearchParams();
  const invalidate = useStudentsInvalidation();
  const { data: me } = useMe();
  const canWrite = me?.permissions.includes("students.write") === true;

  const page = Math.max(1, Number(searchParams.get("page") ?? "1") || 1);
  const searchParam = searchParams.get("search") ?? "";
  const statusParam = searchParams.get("status") ?? "all";
  const sortBy = searchParams.get("sortBy") ?? "fullName";
  const sortOrder = searchParams.get("sortOrder") === "desc" ? "desc" : "asc";
  const [searchInput, setSearchInput] = React.useState(searchParam);

  function updateParams(patch: Record<string, string | undefined>): void {
    const params = new URLSearchParams(searchParams.toString());
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined || value === "") params.delete(key);
      else params.set(key, value);
    }
    const nextQuery = params.toString();
    router.replace(
      nextQuery === "" ? "/app/students" : `/app/students?${nextQuery}`,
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

  const studentsQuery = useStudents({
    page,
    pageSize: PAGE_SIZE,
    sortBy: sortBy as "fullName",
    sortOrder,
    ...(searchParam === "" ? {} : { search: searchParam }),
    ...(statusParam === "all" || statusParam === ""
      ? {}
      : { status: statusParam as "active" }),
  });

  const [confirm, setConfirm] = React.useState<StudentListItem | null>(null);
  const [busy, setBusy] = React.useState(false);

  async function toggleActive(student: StudentListItem): Promise<void> {
    setBusy(true);
    try {
      await setStudentActive(student.id, student.status !== "active");
      toast.success(
        student.status === "active"
          ? t("students.deactivated")
          : t("students.reactivated"),
      );
      setConfirm(null);
      await invalidate();
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        toast.error(error.message || t("api.conflict"));
      } else {
        toast.error(t("api.unexpected"));
      }
    } finally {
      setBusy(false);
    }
  }

  function toggleSort(field: string): void {
    const nextOrder = sortBy === field && sortOrder === "asc" ? "desc" : "asc";
    updateParams({ sortBy: field, sortOrder: nextOrder, page: undefined });
  }

  const data = studentsQuery.data;
  const items = data?.items ?? [];
  const total = data?.totalItems ?? 0;
  const hasFilters = searchParam !== "" || statusParam !== "all";

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-text">
            {t("students.title")}
          </h1>
          <p className="mt-1 text-text-muted">{t("students.description")}</p>
        </div>
        {canWrite ? (
          <Link
            href="/app/students/new"
            className={buttonVariants({ size: "md" })}
          >
            {t("students.new")}
          </Link>
        ) : null}
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          id="student-search"
          label={t("students.search")}
          placeholder={t("students.searchPlaceholder")}
          value={searchInput}
          onChange={(event) => setSearchInput(event.target.value)}
          type="search"
        />
        <Select
          id="student-status"
          label={t("students.statusFilter")}
          value={statusParam}
          onValueChange={(value) =>
            updateParams({
              status: value === "all" ? undefined : value,
              page: undefined,
            })
          }
          options={STATUS_OPTIONS.map((option) => ({
            value: option.value,
            label: t(`students.status.${option.labelKey}`),
          }))}
        />
      </div>

      {studentsQuery.isLoading ? (
        <div className="flex flex-col gap-2" aria-busy="true">
          <Skeleton variant="text" />
          <Skeleton variant="row" />
          <Skeleton variant="row" />
        </div>
      ) : studentsQuery.isError ? (
        <ErrorState
          title={t("students.title")}
          description={t("students.error")}
          requestId={
            studentsQuery.error instanceof ApiError
              ? studentsQuery.error.requestId
              : undefined
          }
          retryLabel={t("common.retry")}
          onRetry={() => void studentsQuery.refetch()}
        />
      ) : items.length === 0 ? (
        <EmptyState
          title={
            hasFilters ? t("students.noResults") : t("students.emptyTitle")
          }
          description={hasFilters ? undefined : t("students.emptyDescription")}
          action={
            hasFilters ? (
              <Button
                variant="secondary"
                onClick={() => {
                  setSearchInput("");
                  updateParams({
                    search: undefined,
                    status: undefined,
                    page: undefined,
                  });
                }}
              >
                {t("students.clearFilters")}
              </Button>
            ) : canWrite ? (
              <Link
                href="/app/students/new"
                className={buttonVariants({ size: "md" })}
              >
                {t("students.new")}
              </Link>
            ) : undefined
          }
        />
      ) : (
        <>
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">{t("students.title")}</caption>
              <thead className="bg-surface-2 text-text-muted">
                <tr>
                  <th scope="col" className="px-4 py-2 font-medium">
                    {t("students.columns.photo")}
                  </th>
                  <th
                    scope="col"
                    className="px-4 py-2 font-medium"
                    aria-sort={
                      sortBy === "studentCode"
                        ? sortOrder === "asc"
                          ? "ascending"
                          : "descending"
                        : "none"
                    }
                  >
                    <button
                      type="button"
                      onClick={() => toggleSort("studentCode")}
                      className="underline-offset-2 hover:underline"
                    >
                      {t("students.columns.studentCode")}
                    </button>
                  </th>
                  <th
                    scope="col"
                    className="px-4 py-2 font-medium"
                    aria-sort={
                      sortBy === "fullName"
                        ? sortOrder === "asc"
                          ? "ascending"
                          : "descending"
                        : "none"
                    }
                  >
                    <button
                      type="button"
                      onClick={() => toggleSort("fullName")}
                      className="underline-offset-2 hover:underline"
                    >
                      {t("students.columns.name")}
                    </button>
                  </th>
                  <th scope="col" className="px-4 py-2 font-medium">
                    {t("students.columns.class")}
                  </th>
                  <th scope="col" className="px-4 py-2 font-medium">
                    {t("students.columns.guardianPhone")}
                  </th>
                  <th scope="col" className="px-4 py-2 font-medium">
                    {t("students.columns.status")}
                  </th>
                  <th scope="col" className="px-4 py-2 text-right font-medium">
                    {t("students.columns.actions")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {items.map((student) => (
                  <tr
                    key={student.id}
                    className="border-t border-border align-middle"
                  >
                    <td className="px-4 py-2">
                      <Avatar name={student.fullName} size="sm" />
                    </td>
                    <td className="px-4 py-2 font-mono text-text-muted">
                      {student.studentCode}
                    </td>
                    <th scope="row" className="px-4 py-2 font-medium text-text">
                      <Link
                        href={`/app/students/${student.id}`}
                        className="underline-offset-2 hover:underline"
                      >
                        {student.fullName}
                      </Link>
                    </th>
                    <td className="px-4 py-2 text-text-muted">
                      {student.className === null
                        ? "—"
                        : `${student.className}${student.sectionName === null ? "" : ` · ${student.sectionName}`}`}
                    </td>
                    <td className="px-4 py-2 text-text-muted">
                      {student.guardianPhone ?? "—"}
                    </td>
                    <td className="px-4 py-2">
                      <StatusBadge variant={statusVariant(student.status)}>
                        {t(`students.status.${student.status}`)}
                      </StatusBadge>
                    </td>
                    <td className="px-4 py-2">
                      <div className="flex flex-wrap items-center justify-end gap-2">
                        <Link
                          href={`/app/students/${student.id}`}
                          className={buttonVariants({
                            size: "sm",
                            variant: "ghost",
                          })}
                        >
                          {t("students.view")}
                        </Link>
                        {canWrite ? (
                          <>
                            <Link
                              href={`/app/students/${student.id}/edit`}
                              className={buttonVariants({
                                size: "sm",
                                variant: "ghost",
                              })}
                            >
                              {t("students.edit")}
                            </Link>
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => setConfirm(student)}
                            >
                              {student.status === "active"
                                ? t("students.deactivate")
                                : t("students.reactivate")}
                            </Button>
                          </>
                        ) : null}
                      </div>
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
              showing: t("students.pagination.showing"),
              previous: t("students.pagination.previous"),
              next: t("students.pagination.next"),
            }}
          />
        </>
      )}

      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(open) => {
          if (!open) setConfirm(null);
        }}
        title={
          confirm?.status === "active"
            ? t("students.deactivateTitle")
            : t("students.reactivateTitle")
        }
        description={
          confirm?.status === "active"
            ? t("students.deactivateDescription", {
                name: confirm.fullName,
              })
            : t("students.reactivateDescription", {
                name: confirm?.fullName ?? "",
              })
        }
        confirmLabel={
          confirm?.status === "active"
            ? t("students.deactivate")
            : t("students.reactivate")
        }
        cancelLabel={t("common.cancel")}
        onConfirm={() => {
          if (confirm) void toggleActive(confirm);
        }}
        loading={busy}
        destructive={confirm?.status === "active"}
        closeLabel={t("common.close")}
      />
    </div>
  );
}

export default function StudentsPage() {
  return (
    <React.Suspense fallback={null}>
      <StudentsView />
    </React.Suspense>
  );
}
