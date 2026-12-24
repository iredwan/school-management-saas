"use client";

import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";
import type { MembershipRole } from "@sms/contracts/auth";
import type { UserListItem } from "@sms/contracts/users";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  ConfirmDialog,
  Dialog,
  DialogContent,
  DialogClose,
} from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { TextField } from "@/components/ui/text-field";
import { useMe } from "@/features/auth/api";
import {
  changeRole,
  createInvitation,
  resendInvitation,
  revokeInvitation,
  suspendMember,
  reactivateMember,
  removeMember,
  useInvitations,
  useUsers,
} from "@/features/users/api";
import { ApiError } from "@/lib/api/client";
import { queryKeys } from "@/lib/query-keys";

const PAGE_SIZES = [10, 25, 50, 100] as const;
const ROLE_VALUES: readonly MembershipRole[] = [
  "school_admin",
  "teacher",
  "accountant",
];
const STATUS_VALUES = ["active", "suspended", "removed"] as const;
const SORT_FIELDS = ["name", "email", "role", "lastLoginAt"] as const;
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

export default function UsersPage() {
  return (
    <React.Suspense fallback={null}>
      <UsersView />
    </React.Suspense>
  );
}

function UsersView() {
  const t = useTranslations();
  const locale = useLocale();
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const { data: me } = useMe();

  const page = Math.max(1, Number(searchParams.get("page") ?? "1") || 1);
  const pageSize = numberOr(searchParams.get("pageSize"), PAGE_SIZES, 25);
  const searchParam = searchParams.get("search") ?? "";
  const roleParam = searchParams.get("role") ?? "";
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
    router.replace(nextQuery === "" ? "/app/users" : `/app/users?${nextQuery}`);
  }

  // Debounced search (AppFlow §5: 300 ms) — the API accepts 2–100 chars.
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
    ...(roleParam ? { role: roleParam as MembershipRole } : {}),
    ...(statusParam ? { status: statusParam as UserListItem["status"] } : {}),
    ...(sortByParam ? { sortBy: sortByParam } : {}),
    sortOrder: sortOrder as "asc" | "desc",
  };
  const usersQuery = useUsers(query);
  const invitationsQuery = useInvitations();
  const canManage = me?.permissions.includes("users.manage") === true;

  const [inviteOpen, setInviteOpen] = React.useState(false);
  const [inviteEmail, setInviteEmail] = React.useState("");
  const [inviteRole, setInviteRole] = React.useState<MembershipRole>("teacher");
  const [inviteError, setInviteError] = React.useState<string | null>(null);
  const [inviteFieldError, setInviteFieldError] = React.useState<string | null>(
    null,
  );
  const [inviting, setInviting] = React.useState(false);

  const [roleTarget, setRoleTarget] = React.useState<UserListItem | null>(null);
  const [roleValue, setRoleValue] = React.useState<MembershipRole>("teacher");
  const [rolePassword, setRolePassword] = React.useState("");
  const [roleError, setRoleError] = React.useState<string | null>(null);
  const [roleFieldError, setRoleFieldError] = React.useState<string | null>(
    null,
  );
  const [savingRole, setSavingRole] = React.useState(false);

  const [confirmTarget, setConfirmTarget] = React.useState<{
    readonly kind: "suspend" | "remove";
    readonly member: UserListItem;
  } | null>(null);
  const [confirmBusy, setConfirmBusy] = React.useState(false);

  async function invalidateAll(): Promise<void> {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["users"] }),
      queryClient.invalidateQueries({ queryKey: queryKeys.invitations }),
    ]);
  }

  async function submitInvite(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    setInviteError(null);
    setInviteFieldError(null);
    const email = inviteEmail.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setInviteFieldError(t("pages.users.inviteDialog.invalidEmail"));
      return;
    }
    setInviting(true);
    try {
      await createInvitation({ email, role: inviteRole });
      setInviteOpen(false);
      setInviteEmail("");
      setInviteRole("teacher");
      toast.success(t("pages.users.inviteDialog.success"));
      await invalidateAll();
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.status === 409) {
          setInviteError(t("pages.users.inviteDialog.conflict"));
        } else if (error.status === 422 && error.fieldErrors?.email) {
          setInviteFieldError(error.fieldErrors.email);
        } else if (error.status === 403) {
          setInviteError(t("api.noPermission"));
        } else {
          setInviteError(t("api.unexpected"));
        }
      } else {
        setInviteError(t("api.unexpected"));
      }
    } finally {
      setInviting(false);
    }
  }

  function openRoleDialog(member: UserListItem): void {
    setRoleTarget(member);
    setRoleValue(member.role);
    setRolePassword("");
    setRoleError(null);
    setRoleFieldError(null);
  }

  async function submitRole(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    if (!roleTarget) return;
    setRoleError(null);
    setRoleFieldError(null);
    setSavingRole(true);
    try {
      await changeRole(roleTarget.membershipId, {
        role: roleValue,
        currentPassword: rolePassword,
      });
      setRoleTarget(null);
      toast.success(t("pages.users.roleDialog.success"));
      await invalidateAll();
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.status === 422 && error.fieldErrors?.currentPassword) {
          setRoleFieldError(t("pages.users.roleDialog.passwordWrong"));
        } else if (error.status === 409) {
          setRoleError(error.message);
        } else if (error.status === 403) {
          setRoleError(t("api.noPermission"));
        } else {
          setRoleError(t("api.unexpected"));
        }
      } else {
        setRoleError(t("api.unexpected"));
      }
    } finally {
      setSavingRole(false);
    }
  }

  async function runConfirm(): Promise<void> {
    if (!confirmTarget) return;
    setConfirmBusy(true);
    try {
      if (confirmTarget.kind === "suspend") {
        await suspendMember(confirmTarget.member.membershipId);
        toast.success(t("pages.users.suspendDialog.success"));
      } else {
        await removeMember(confirmTarget.member.membershipId);
        toast.success(t("pages.users.removeDialog.success"));
      }
      setConfirmTarget(null);
      await invalidateAll();
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        toast.error(error.message);
      } else if (error instanceof ApiError && error.status === 403) {
        toast.error(t("api.noPermission"));
      } else {
        toast.error(t("api.unexpected"));
      }
    } finally {
      setConfirmBusy(false);
    }
  }

  async function reactivate(member: UserListItem): Promise<void> {
    try {
      await reactivateMember(member.membershipId);
      toast.success(t("pages.users.reactivateSuccess"));
      await invalidateAll();
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        toast.error(error.message);
      } else {
        toast.error(t("api.unexpected"));
      }
    }
  }

  async function resend(id: string): Promise<void> {
    try {
      await resendInvitation(id);
      toast.success(t("pages.users.invitations.resent"));
      await invalidateAll();
    } catch {
      toast.error(t("api.unexpected"));
    }
  }

  async function revoke(id: string): Promise<void> {
    try {
      await revokeInvitation(id);
      toast.success(t("pages.users.invitations.revoked"));
      await invalidateAll();
    } catch {
      toast.error(t("api.unexpected"));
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

  const data = usersQuery.data;
  const items = data?.items ?? [];
  const total = data?.totalItems ?? 0;
  const totalPages = data?.totalPages ?? 0;
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = total === 0 ? 0 : Math.min(total, page * pageSize);
  const filtersActive =
    searchParam !== "" || roleParam !== "" || statusParam !== "";

  const roleOptions = ROLE_VALUES.map((value) => ({
    value,
    label: t(`roles.${value}`),
  }));
  const statusOptions = STATUS_VALUES.map((value) => ({
    value,
    label: t(`pages.users.statuses.${value}`),
  }));
  const dateFormatter = new Intl.DateTimeFormat(
    locale === "bn" ? "bn-BD" : "en-GB",
    {
      dateStyle: "medium",
    },
  );

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-text">
            {t("pages.users.title")}
          </h1>
          <p className="mt-1 text-text-muted">{t("pages.users.description")}</p>
        </div>
        {canManage ? (
          <Button onClick={() => setInviteOpen(true)}>
            {t("pages.users.invite")}
          </Button>
        ) : null}
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-56 flex-1">
          <TextField
            id="users-search"
            label={t("pages.users.search")}
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
            type="search"
          />
        </div>
        <Select
          id="users-role-filter"
          label={t("pages.users.filters.role")}
          value={roleParam === "" ? "all" : roleParam}
          onValueChange={(value) =>
            updateParams({
              role: value === "all" ? undefined : value,
              page: undefined,
            })
          }
          options={[
            { value: "all", label: t("pages.users.filters.all") },
            ...roleOptions,
          ]}
        />
        <Select
          id="users-status-filter"
          label={t("pages.users.filters.status")}
          value={statusParam === "" ? "all" : statusParam}
          onValueChange={(value) =>
            updateParams({
              status: value === "all" ? undefined : value,
              page: undefined,
            })
          }
          options={[
            { value: "all", label: t("pages.users.filters.all") },
            ...statusOptions,
          ]}
        />
        <Select
          id="users-page-size"
          label={t("pages.users.pagination.pageSize")}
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
          title={t("pages.users.title")}
          description={
            usersQuery.error instanceof ApiError &&
            usersQuery.error.status === 403
              ? t("api.noPermission")
              : t("pages.users.error")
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
              ? t("pages.users.empty.title")
              : t("pages.users.empty.title")
          }
          description={t("pages.users.empty.description")}
          action={
            filtersActive ? (
              <Button
                variant="secondary"
                onClick={() => {
                  setSearchInput("");
                  updateParams({
                    search: undefined,
                    role: undefined,
                    status: undefined,
                    page: undefined,
                  });
                }}
              >
                {t("pages.users.empty.clear")}
              </Button>
            ) : undefined
          }
        />
      ) : null}

      {data && items.length > 0 ? (
        <>
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full min-w-[720px] border-collapse text-sm">
              <caption className="sr-only">{t("pages.users.title")}</caption>
              <thead className="bg-surface-2 text-left text-text-muted">
                <tr>
                  <th scope="col" className="px-3 py-2 font-medium">
                    <button
                      type="button"
                      className="inline-flex items-center gap-1"
                      onClick={() => toggleSort("name")}
                      aria-label={t("pages.users.columns.name")}
                    >
                      {t("pages.users.columns.name")} {sortIndicator("name")}
                    </button>
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    <button
                      type="button"
                      className="inline-flex items-center gap-1"
                      onClick={() => toggleSort("email")}
                      aria-label={t("pages.users.columns.email")}
                    >
                      {t("pages.users.columns.email")} {sortIndicator("email")}
                    </button>
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    <button
                      type="button"
                      className="inline-flex items-center gap-1"
                      onClick={() => toggleSort("role")}
                      aria-label={t("pages.users.columns.role")}
                    >
                      {t("pages.users.columns.role")} {sortIndicator("role")}
                    </button>
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t("pages.users.columns.status")}
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t("pages.users.columns.verified")}
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    <button
                      type="button"
                      className="inline-flex items-center gap-1"
                      onClick={() => toggleSort("lastLoginAt")}
                      aria-label={t("pages.users.columns.lastLogin")}
                    >
                      {t("pages.users.columns.lastLogin")}{" "}
                      {sortIndicator("lastLoginAt")}
                    </button>
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t("pages.users.columns.actions")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {items.map((member) => {
                  const isSelf = member.userId === me?.user.id;
                  return (
                    <tr
                      key={member.membershipId}
                      className="border-t border-border"
                    >
                      <td className="px-3 py-2 text-text">{member.name}</td>
                      <td className="px-3 py-2 text-text-muted">
                        {member.email}
                      </td>
                      <td className="px-3 py-2 text-text">
                        {t(`roles.${member.role}`)}
                      </td>
                      <td className="px-3 py-2">
                        <StatusBadge
                          variant={
                            member.status === "active"
                              ? "success"
                              : member.status === "suspended"
                                ? "warning"
                                : "neutral"
                          }
                        >
                          {t(`pages.users.statuses.${member.status}`)}
                        </StatusBadge>
                      </td>
                      <td className="px-3 py-2 text-text-muted">
                        {member.emailVerified
                          ? t("pages.users.verified.yes")
                          : t("pages.users.verified.no")}
                      </td>
                      <td className="px-3 py-2 text-text-muted">
                        {member.lastLoginAt
                          ? dateFormatter.format(new Date(member.lastLoginAt))
                          : t("pages.users.never")}
                      </td>
                      <td className="px-3 py-2">
                        {canManage ? (
                          <div className="flex flex-wrap gap-1">
                            <Button
                              variant="ghost"
                              size="sm"
                              disabled={isSelf}
                              title={
                                isSelf ? t("pages.users.selfLocked") : undefined
                              }
                              onClick={() => openRoleDialog(member)}
                            >
                              {t("pages.users.actions.changeRole")}
                            </Button>
                            {member.status === "active" ? (
                              <Button
                                variant="ghost"
                                size="sm"
                                disabled={isSelf}
                                title={
                                  isSelf
                                    ? t("pages.users.selfLocked")
                                    : undefined
                                }
                                onClick={() =>
                                  setConfirmTarget({ kind: "suspend", member })
                                }
                              >
                                {t("pages.users.actions.suspend")}
                              </Button>
                            ) : (
                              <Button
                                variant="ghost"
                                size="sm"
                                disabled={member.status === "removed"}
                                onClick={() => void reactivate(member)}
                              >
                                {t("pages.users.actions.reactivate")}
                              </Button>
                            )}
                            <Button
                              variant="ghost"
                              size="sm"
                              disabled={isSelf}
                              title={
                                isSelf ? t("pages.users.selfLocked") : undefined
                              }
                              onClick={() =>
                                setConfirmTarget({ kind: "remove", member })
                              }
                            >
                              {t("pages.users.actions.remove")}
                            </Button>
                          </div>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-text-muted">
              {t("pages.users.pagination.showing", { from, to, total })}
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
                {t("pages.users.pagination.previous")}
              </Button>
              <span className="text-sm text-text-muted">
                {t("pages.users.pagination.page", {
                  page,
                  pages: Math.max(totalPages, 1),
                })}
              </span>
              <Button
                variant="secondary"
                size="sm"
                disabled={page >= totalPages}
                onClick={() => updateParams({ page: String(page + 1) })}
              >
                {t("pages.users.pagination.next")}
              </Button>
            </div>
          </div>
        </>
      ) : null}

      <section className="flex flex-col gap-3">
        <h2 className="text-xl font-semibold text-text">
          {t("pages.users.invitations.title")}
        </h2>
        {invitationsQuery.data && invitationsQuery.data.items.length === 0 ? (
          <p className="text-sm text-text-muted">
            {t("pages.users.invitations.empty")}
          </p>
        ) : null}
        {invitationsQuery.data && invitationsQuery.data.items.length > 0 ? (
          <ul className="flex flex-col gap-2">
            {invitationsQuery.data.items.map((invitation) => (
              <li
                key={invitation.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-surface p-3"
              >
                <div className="flex flex-col">
                  <span className="font-medium text-text">
                    {invitation.email}
                  </span>
                  <span className="text-sm text-text-muted">
                    {t(`roles.${invitation.role}`)} ·{" "}
                    {t("pages.users.invitations.expires", {
                      date: dateFormatter.format(
                        new Date(invitation.expiresAt),
                      ),
                    })}
                  </span>
                </div>
                {canManage ? (
                  <div className="flex gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => void resend(invitation.id)}
                    >
                      {t("pages.users.actions.resend")}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => void revoke(invitation.id)}
                    >
                      {t("pages.users.actions.revoke")}
                    </Button>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
      </section>

      <Dialog open={inviteOpen} onOpenChange={setInviteOpen}>
        <DialogContent
          title={t("pages.users.inviteDialog.title")}
          description={t("pages.users.inviteDialog.description")}
          closeLabel={t("common.close")}
        >
          <form
            className="flex flex-col gap-4"
            onSubmit={(event) => void submitInvite(event)}
          >
            {inviteError ? <Alert variant="danger">{inviteError}</Alert> : null}
            <TextField
              id="invite-email"
              label={t("pages.users.inviteDialog.email")}
              type="email"
              value={inviteEmail}
              onChange={(event) => setInviteEmail(event.target.value)}
              error={inviteFieldError ?? undefined}
            />
            <Select
              id="invite-role"
              label={t("pages.users.inviteDialog.role")}
              value={inviteRole}
              onValueChange={(value) => setInviteRole(value as MembershipRole)}
              options={roleOptions}
            />
            <div className="flex justify-end gap-3">
              <DialogClose asChild>
                <Button variant="secondary">{t("common.cancel")}</Button>
              </DialogClose>
              <Button type="submit" loading={inviting}>
                {t("pages.users.inviteDialog.submit")}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={roleTarget !== null}
        onOpenChange={(open) => {
          if (!open) setRoleTarget(null);
        }}
      >
        <DialogContent
          title={t("pages.users.roleDialog.title")}
          description={t("pages.users.roleDialog.description")}
          closeLabel={t("common.close")}
        >
          <form
            className="flex flex-col gap-4"
            onSubmit={(event) => void submitRole(event)}
          >
            {roleError ? <Alert variant="danger">{roleError}</Alert> : null}
            <Select
              id="role-dialog-role"
              label={t("pages.users.roleDialog.role")}
              value={roleValue}
              onValueChange={(value) => setRoleValue(value as MembershipRole)}
              options={roleOptions}
            />
            <TextField
              id="role-dialog-password"
              label={t("pages.users.roleDialog.passwordLabel")}
              type="password"
              autoComplete="current-password"
              value={rolePassword}
              onChange={(event) => setRolePassword(event.target.value)}
              error={roleFieldError ?? undefined}
            />
            <div className="flex justify-end gap-3">
              <DialogClose asChild>
                <Button variant="secondary">{t("common.cancel")}</Button>
              </DialogClose>
              <Button type="submit" loading={savingRole}>
                {t("pages.users.roleDialog.submit")}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={confirmTarget !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmTarget(null);
        }}
        title={
          confirmTarget?.kind === "remove"
            ? t("pages.users.removeDialog.title")
            : t("pages.users.suspendDialog.title")
        }
        description={
          confirmTarget?.kind === "remove"
            ? t("pages.users.removeDialog.description", {
                name: confirmTarget.member.name,
              })
            : confirmTarget
              ? t("pages.users.suspendDialog.description", {
                  name: confirmTarget.member.name,
                })
              : ""
        }
        confirmLabel={
          confirmTarget?.kind === "remove"
            ? t("pages.users.removeDialog.submit")
            : t("pages.users.suspendDialog.submit")
        }
        cancelLabel={t("common.cancel")}
        closeLabel={t("common.close")}
        destructive
        loading={confirmBusy}
        onConfirm={() => void runConfirm()}
      />
    </div>
  );
}
