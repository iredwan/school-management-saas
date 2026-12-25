"use client";

import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";
import type { PlatformSchoolItem } from "@sms/contracts/platform";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  ConfirmDialog,
  Dialog,
  DialogClose,
  DialogContent,
} from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { TextField } from "@/components/ui/text-field";
import {
  approvePlatformSchool,
  archivePlatformSchool,
  startSupportMode,
  suspendPlatformSchool,
  usePlatformSchools,
} from "@/features/platform/api";
import { ApiError } from "@/lib/api/client";

const PAGE_SIZES = [10, 25, 50, 100] as const;
const STATUS_VALUES = ["pending", "active", "suspended", "archived"] as const;
const SORT_FIELDS = ["name", "createdAt"] as const;
type SortField = (typeof SORT_FIELDS)[number];

function numberOr<T extends number>(
  value: string | null,
  allowed: readonly T[],
  fallback: T,
): T {
  const parsed = Number(value);
  return (allowed as readonly number[]).includes(parsed)
    ? (parsed as T)
    : fallback;
}

function isSortField(value: string | null): value is SortField {
  return value !== null && (SORT_FIELDS as readonly string[]).includes(value);
}

function statusVariant(
  status: PlatformSchoolItem["status"],
): "success" | "warning" | "danger" | "neutral" {
  switch (status) {
    case "active":
      return "success";
    case "pending":
      return "warning";
    case "suspended":
      return "danger";
    default:
      return "neutral";
  }
}

export default function PlatformSchoolsPage() {
  return (
    <React.Suspense fallback={null}>
      <PlatformSchoolsView />
    </React.Suspense>
  );
}

function PlatformSchoolsView() {
  const t = useTranslations();
  const locale = useLocale();
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();

  const page = Math.max(1, Number(searchParams.get("page") ?? "1") || 1);
  const pageSize = numberOr(searchParams.get("pageSize"), PAGE_SIZES, 25);
  const searchParam = searchParams.get("search") ?? "";
  const statusParam = searchParams.get("status") ?? "";
  const sortByParam = isSortField(searchParams.get("sortBy"))
    ? (searchParams.get("sortBy") as SortField)
    : undefined;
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
      nextQuery === "" ? "/platform/schools" : `/platform/schools?${nextQuery}`,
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

  const query = {
    page,
    pageSize,
    ...(searchParam ? { search: searchParam } : {}),
    ...(statusParam
      ? { status: statusParam as PlatformSchoolItem["status"] }
      : {}),
    ...(sortByParam ? { sortBy: sortByParam } : {}),
    sortOrder: sortOrder as "asc" | "desc",
  };
  const schoolsQuery = usePlatformSchools(query);

  const [suspendTarget, setSuspendTarget] =
    React.useState<PlatformSchoolItem | null>(null);
  const [suspendReason, setSuspendReason] = React.useState("");
  const [suspendError, setSuspendError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  const [archiveTarget, setArchiveTarget] =
    React.useState<PlatformSchoolItem | null>(null);

  async function invalidate(): Promise<void> {
    await queryClient.invalidateQueries({ queryKey: ["platform", "schools"] });
  }

  async function approve(school: PlatformSchoolItem): Promise<void> {
    setBusy(true);
    try {
      await approvePlatformSchool(school.id, { version: school.version });
      toast.success(
        school.status === "suspended"
          ? t("platform.schools.toast.reactivated")
          : t("platform.schools.toast.approved"),
      );
      await invalidate();
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        toast.error(t("platform.schools.conflict"));
        await invalidate();
      } else if (error instanceof ApiError && error.status === 403) {
        toast.error(t("api.noPermission"));
      } else {
        toast.error(t("api.unexpected"));
      }
    } finally {
      setBusy(false);
    }
  }

  async function submitSuspend(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    if (!suspendTarget) return;
    const reason = suspendReason.trim();
    if (reason.length < 3) {
      setSuspendError(t("platform.schools.suspendDialog.reasonRequired"));
      return;
    }
    setSuspendError(null);
    setBusy(true);
    try {
      await suspendPlatformSchool(suspendTarget.id, {
        reason,
        version: suspendTarget.version,
      });
      setSuspendTarget(null);
      setSuspendReason("");
      toast.success(t("platform.schools.toast.suspended"));
      await invalidate();
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        setSuspendError(t("platform.schools.conflict"));
      } else if (error instanceof ApiError && error.status === 403) {
        setSuspendError(t("api.noPermission"));
      } else {
        setSuspendError(t("api.unexpected"));
      }
    } finally {
      setBusy(false);
    }
  }

  async function runArchive(): Promise<void> {
    if (!archiveTarget) return;
    setBusy(true);
    try {
      await archivePlatformSchool(archiveTarget.id, {
        version: archiveTarget.version,
      });
      setArchiveTarget(null);
      toast.success(t("platform.schools.toast.archived"));
      await invalidate();
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        toast.error(t("platform.schools.conflict"));
        await invalidate();
      } else if (error instanceof ApiError && error.status === 403) {
        toast.error(t("api.noPermission"));
      } else {
        toast.error(t("api.unexpected"));
      }
    } finally {
      setBusy(false);
    }
  }

  async function openSupport(school: PlatformSchoolItem): Promise<void> {
    setBusy(true);
    try {
      await startSupportMode(school.id);
      await queryClient.invalidateQueries({ queryKey: ["me"] });
      toast.success(
        t("platform.schools.toast.supportStarted", { school: school.name }),
      );
      router.push("/app/dashboard");
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) {
        toast.error(t("platform.schools.notFound"));
        await invalidate();
      } else {
        toast.error(t("api.unexpected"));
      }
    } finally {
      setBusy(false);
    }
  }

  function toggleSort(field: SortField): void {
    const nextOrder =
      sortByParam === field && sortOrder === "asc" ? "desc" : "asc";
    updateParams({ sortBy: field, sortOrder: nextOrder, page: undefined });
  }

  function sortIndicator(field: SortField): string {
    if (sortByParam !== field) return "";
    return sortOrder === "asc" ? "↑" : "↓";
  }

  const data = schoolsQuery.data;
  const items = data?.items ?? [];
  const total = data?.totalItems ?? 0;
  const totalPages = data?.totalPages ?? 0;
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = total === 0 ? 0 : Math.min(total, page * pageSize);
  const filtersActive = searchParam !== "" || statusParam !== "";

  const dateFormatter = new Intl.DateTimeFormat(
    locale === "bn" ? "bn-BD" : "en-GB",
    { dateStyle: "medium" },
  );

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-bold text-text">
          {t("platform.schools.title")}
        </h1>
        <p className="mt-1 text-text-muted">{t("platform.schools.subtitle")}</p>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-56 flex-1">
          <TextField
            id="platform-schools-search"
            label={t("platform.schools.search")}
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
            type="search"
          />
        </div>
        <Select
          id="platform-schools-status"
          label={t("platform.schools.filters.status")}
          value={statusParam === "" ? "all" : statusParam}
          onValueChange={(value) =>
            updateParams({
              status: value === "all" ? undefined : value,
              page: undefined,
            })
          }
          options={[
            { value: "all", label: t("platform.schools.filters.all") },
            ...STATUS_VALUES.map((value) => ({
              value,
              label: t(`platform.schools.statuses.${value}`),
            })),
          ]}
        />
        <Select
          id="platform-schools-page-size"
          label={t("platform.schools.pagination.pageSize")}
          value={String(pageSize)}
          onValueChange={(value) =>
            updateParams({ pageSize: value, page: undefined })
          }
          options={PAGE_SIZES.map((size) => ({
            value: String(size),
            label: String(size),
          }))}
        />
      </div>

      {schoolsQuery.isLoading ? (
        <div className="flex flex-col gap-2" aria-busy="true">
          <Skeleton variant="row" />
          <Skeleton variant="row" />
          <Skeleton variant="row" />
        </div>
      ) : null}

      {schoolsQuery.isError ? (
        <ErrorState
          title={t("platform.schools.title")}
          description={
            schoolsQuery.error instanceof ApiError &&
            schoolsQuery.error.status === 403
              ? t("api.noPermission")
              : t("platform.schools.error")
          }
          requestId={
            schoolsQuery.error instanceof ApiError
              ? schoolsQuery.error.requestId
              : undefined
          }
          retryLabel={t("common.retry")}
          onRetry={() => {
            void schoolsQuery.refetch();
          }}
        />
      ) : null}

      {data && items.length === 0 ? (
        <EmptyState
          title={
            filtersActive
              ? t("platform.schools.empty.filteredTitle")
              : t("platform.schools.empty.title")
          }
          description={
            filtersActive
              ? t("platform.schools.empty.filteredDescription")
              : t("platform.schools.empty.description")
          }
          action={
            filtersActive ? (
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
                {t("platform.schools.empty.clear")}
              </Button>
            ) : undefined
          }
        />
      ) : null}

      {data && items.length > 0 ? (
        <>
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full min-w-[860px] border-collapse text-sm">
              <caption className="sr-only">
                {t("platform.schools.title")}
              </caption>
              <thead className="bg-surface-2 text-left text-text-muted">
                <tr>
                  <th scope="col" className="px-3 py-2 font-medium">
                    <button
                      type="button"
                      className="inline-flex items-center gap-1"
                      onClick={() => toggleSort("name")}
                      aria-label={t("platform.schools.columns.name")}
                    >
                      {t("platform.schools.columns.name")}{" "}
                      {sortIndicator("name")}
                    </button>
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t("platform.schools.columns.status")}
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t("platform.schools.columns.members")}
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    <button
                      type="button"
                      className="inline-flex items-center gap-1"
                      onClick={() => toggleSort("createdAt")}
                      aria-label={t("platform.schools.columns.createdAt")}
                    >
                      {t("platform.schools.columns.createdAt")}{" "}
                      {sortIndicator("createdAt")}
                    </button>
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t("platform.schools.columns.actions")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {items.map((school) => (
                  <tr key={school.id} className="border-t border-border">
                    <td className="px-3 py-2">
                      <div className="font-medium text-text">{school.name}</div>
                      <div className="text-xs text-text-subtle">
                        {school.slug}
                      </div>
                    </td>
                    <td className="px-3 py-2">
                      <StatusBadge variant={statusVariant(school.status)}>
                        {t(`platform.schools.statuses.${school.status}`)}
                      </StatusBadge>
                    </td>
                    <td className="px-3 py-2 text-text-muted">
                      {school.activeMembers}
                    </td>
                    <td className="px-3 py-2 text-text-muted">
                      {dateFormatter.format(new Date(school.createdAt))}
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex flex-wrap gap-1">
                        {school.status === "pending" ||
                        school.status === "suspended" ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={busy}
                            onClick={() => void approve(school)}
                          >
                            {school.status === "suspended"
                              ? t("platform.schools.actions.reactivate")
                              : t("platform.schools.actions.approve")}
                          </Button>
                        ) : null}
                        {school.status === "pending" ||
                        school.status === "active" ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={busy}
                            onClick={() => {
                              setSuspendTarget(school);
                              setSuspendReason("");
                              setSuspendError(null);
                            }}
                          >
                            {t("platform.schools.actions.suspend")}
                          </Button>
                        ) : null}
                        {school.status !== "archived" ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={busy}
                            onClick={() => setArchiveTarget(school)}
                          >
                            {t("platform.schools.actions.archive")}
                          </Button>
                        ) : null}
                        {school.status !== "archived" ? (
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={busy}
                            onClick={() => void openSupport(school)}
                          >
                            {t("platform.schools.actions.openSupport")}
                          </Button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-text-muted">
              {t("platform.schools.pagination.showing", { from, to, total })}
            </p>
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                disabled={page <= 1}
                onClick={() =>
                  updateParams({ page: String(Math.max(1, page - 1)) })
                }
              >
                {t("platform.schools.pagination.previous")}
              </Button>
              <span className="text-sm text-text-muted">
                {t("platform.schools.pagination.page", {
                  page,
                  pages: Math.max(totalPages, 1),
                })}
              </span>
              <Button
                variant="secondary"
                size="sm"
                disabled={page >= Math.max(totalPages, 1)}
                onClick={() => updateParams({ page: String(page + 1) })}
              >
                {t("platform.schools.pagination.next")}
              </Button>
            </div>
          </div>
        </>
      ) : null}

      {suspendTarget ? (
        <Dialog open onOpenChange={(open) => !open && setSuspendTarget(null)}>
          <DialogContent
            title={t("platform.schools.suspendDialog.title", {
              school: suspendTarget.name,
            })}
            description={t("platform.schools.suspendDialog.description")}
            closeLabel={t("common.close")}
          >
            <form onSubmit={submitSuspend} className="flex flex-col gap-4">
              {suspendError ? (
                <Alert variant="danger">{suspendError}</Alert>
              ) : null}
              <TextField
                id="platform-suspend-reason"
                label={t("platform.schools.suspendDialog.reason")}
                value={suspendReason}
                onChange={(event) => setSuspendReason(event.target.value)}
                error={
                  suspendError ===
                  t("platform.schools.suspendDialog.reasonRequired")
                    ? suspendError
                    : undefined
                }
                required
              />
              <div className="flex justify-end gap-2">
                <DialogClose asChild>
                  <Button variant="secondary" type="button" disabled={busy}>
                    {t("common.cancel")}
                  </Button>
                </DialogClose>
                <Button type="submit" variant="danger" loading={busy}>
                  {t("platform.schools.actions.suspend")}
                </Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>
      ) : null}

      <ConfirmDialog
        open={archiveTarget !== null}
        onOpenChange={(open) => !open && setArchiveTarget(null)}
        title={t("platform.schools.archiveDialog.title", {
          school: archiveTarget?.name ?? "",
        })}
        description={t("platform.schools.archiveDialog.description")}
        confirmLabel={t("platform.schools.actions.archive")}
        cancelLabel={t("common.cancel")}
        closeLabel={t("common.close")}
        destructive
        loading={busy}
        onConfirm={() => {
          void runArchive();
        }}
      />
    </div>
  );
}
