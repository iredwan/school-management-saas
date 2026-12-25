"use client";

import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { TextField } from "@/components/ui/text-field";
import { usePlatformUsers } from "@/features/platform/api";
import { ApiError } from "@/lib/api/client";

const PAGE_SIZES = [10, 25, 50, 100] as const;
const STATUS_VALUES = ["active", "disabled"] as const;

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

export default function PlatformUsersPage() {
  return (
    <React.Suspense fallback={null}>
      <PlatformUsersView />
    </React.Suspense>
  );
}

function PlatformUsersView() {
  const t = useTranslations();
  const locale = useLocale();
  const router = useRouter();
  const searchParams = useSearchParams();

  const page = Math.max(1, Number(searchParams.get("page") ?? "1") || 1);
  const pageSize = numberOr(searchParams.get("pageSize"), PAGE_SIZES, 25);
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
      nextQuery === "" ? "/platform/users" : `/platform/users?${nextQuery}`,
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
    ...(statusParam ? { status: statusParam as "active" | "disabled" } : {}),
  };
  const usersQuery = usePlatformUsers(query);

  const data = usersQuery.data;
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
          {t("platform.users.title")}
        </h1>
        <p className="mt-1 text-text-muted">{t("platform.users.subtitle")}</p>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-56 flex-1">
          <TextField
            id="platform-users-search"
            label={t("platform.users.search")}
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
            type="search"
          />
        </div>
        <Select
          id="platform-users-status"
          label={t("platform.users.filters.status")}
          value={statusParam === "" ? "all" : statusParam}
          onValueChange={(value) =>
            updateParams({
              status: value === "all" ? undefined : value,
              page: undefined,
            })
          }
          options={[
            { value: "all", label: t("platform.users.filters.all") },
            ...STATUS_VALUES.map((value) => ({
              value,
              label: t(`platform.users.statuses.${value}`),
            })),
          ]}
        />
        <Select
          id="platform-users-page-size"
          label={t("platform.users.pagination.pageSize")}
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

      {usersQuery.isLoading ? (
        <div className="flex flex-col gap-2" aria-busy="true">
          <Skeleton variant="row" />
          <Skeleton variant="row" />
          <Skeleton variant="row" />
        </div>
      ) : null}

      {usersQuery.isError ? (
        <ErrorState
          title={t("platform.users.title")}
          description={
            usersQuery.error instanceof ApiError &&
            usersQuery.error.status === 403
              ? t("api.noPermission")
              : t("platform.users.error")
          }
          requestId={
            usersQuery.error instanceof ApiError
              ? usersQuery.error.requestId
              : undefined
          }
          retryLabel={t("common.retry")}
          onRetry={() => {
            void usersQuery.refetch();
          }}
        />
      ) : null}

      {data && items.length === 0 ? (
        <EmptyState
          title={
            filtersActive
              ? t("platform.users.empty.filteredTitle")
              : t("platform.users.empty.title")
          }
          description={
            filtersActive
              ? t("platform.users.empty.filteredDescription")
              : t("platform.users.empty.description")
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
                {t("platform.users.empty.clear")}
              </Button>
            ) : undefined
          }
        />
      ) : null}

      {data && items.length > 0 ? (
        <>
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full min-w-[860px] border-collapse text-sm">
              <caption className="sr-only">{t("platform.users.title")}</caption>
              <thead className="bg-surface-2 text-left text-text-muted">
                <tr>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t("platform.users.columns.name")}
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t("platform.users.columns.status")}
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t("platform.users.columns.memberships")}
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t("platform.users.columns.lastLogin")}
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t("platform.users.columns.createdAt")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {items.map((user) => (
                  <tr key={user.id} className="border-t border-border">
                    <td className="px-3 py-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-text">
                          {user.name}
                        </span>
                        {user.platformRole === "super_admin" ? (
                          <StatusBadge variant="info">
                            {t("platform.users.superAdmin")}
                          </StatusBadge>
                        ) : null}
                      </div>
                      <div className="text-xs text-text-subtle">
                        {user.email}
                      </div>
                    </td>
                    <td className="px-3 py-2">
                      <StatusBadge
                        variant={
                          user.status === "active" ? "success" : "neutral"
                        }
                      >
                        {t(`platform.users.statuses.${user.status}`)}
                      </StatusBadge>
                    </td>
                    <td className="px-3 py-2 text-text-muted">
                      {user.memberships.length === 0 ? (
                        <span>{t("platform.users.noMembership")}</span>
                      ) : (
                        <ul className="flex flex-col gap-1">
                          {user.memberships.map((membership) => (
                            <li key={membership.schoolId}>
                              {membership.schoolName} ·{" "}
                              {t(`roles.${membership.role}`)}
                              {membership.status !== "active" ? (
                                <span className="text-warning">
                                  {" "}
                                  (
                                  {t(
                                    `platform.users.membershipStatuses.${membership.status}`,
                                  )}
                                  )
                                </span>
                              ) : null}
                            </li>
                          ))}
                        </ul>
                      )}
                    </td>
                    <td className="px-3 py-2 text-text-muted">
                      {user.lastLoginAt
                        ? dateFormatter.format(new Date(user.lastLoginAt))
                        : t("platform.users.never")}
                    </td>
                    <td className="px-3 py-2 text-text-muted">
                      {dateFormatter.format(new Date(user.createdAt))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-text-muted">
              {t("platform.users.pagination.showing", { from, to, total })}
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
                {t("platform.users.pagination.previous")}
              </Button>
              <span className="text-sm text-text-muted">
                {t("platform.users.pagination.page", {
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
                {t("platform.users.pagination.next")}
              </Button>
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}
