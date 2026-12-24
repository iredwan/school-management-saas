"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { Teacher } from "@sms/contracts/teachers";
import { Alert } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { TextField } from "@/components/ui/text-field";
import { ListPagination } from "@/features/academics/ui";
import { useMe } from "@/features/auth/api";
import {
  createTeacher,
  updateTeacher,
  useTeachers,
  useTeachersInvalidation,
} from "@/features/teachers/api";
import { ApiError } from "@/lib/api/client";

const PAGE_SIZE = 25;

interface TeacherFormState {
  readonly id?: string;
  readonly version?: number;
  readonly employeeCode: string;
  readonly fullName: string;
  readonly phone: string;
  readonly email: string;
  readonly joinedOn: string;
}

const EMPTY_FORM: TeacherFormState = {
  employeeCode: "",
  fullName: "",
  phone: "",
  email: "",
  joinedOn: "",
};

function statusVariant(status: string): "success" | "neutral" {
  return status === "active" ? "success" : "neutral";
}

function TeachersView() {
  const t = useTranslations();
  const router = useRouter();
  const searchParams = useSearchParams();
  const invalidate = useTeachersInvalidation();
  const { data: me } = useMe();
  const canWrite = me?.permissions.includes("teachers.write") === true;

  const page = Math.max(1, Number(searchParams.get("page") ?? "1") || 1);
  const searchParam = searchParams.get("search") ?? "";
  const statusParam = searchParams.get("status") ?? "all";
  const [searchInput, setSearchInput] = React.useState(searchParam);

  function updateParams(patch: Record<string, string | undefined>): void {
    const params = new URLSearchParams(searchParams.toString());
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined || value === "") params.delete(key);
      else params.set(key, value);
    }
    const nextQuery = params.toString();
    router.replace(
      nextQuery === "" ? "/app/teachers" : `/app/teachers?${nextQuery}`,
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

  const teachersQuery = useTeachers({
    page,
    pageSize: PAGE_SIZE,
    ...(searchParam === "" ? {} : { search: searchParam }),
    ...(statusParam === "all" || statusParam === ""
      ? {}
      : { status: statusParam as "active" }),
  });

  const [form, setForm] = React.useState<TeacherFormState | null>(null);
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [banner, setBanner] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);

  function openCreate(): void {
    setErrors({});
    setBanner(null);
    setForm(EMPTY_FORM);
  }

  function openEdit(teacher: Teacher): void {
    setErrors({});
    setBanner(null);
    setForm({
      id: teacher.id,
      version: teacher.version,
      employeeCode: teacher.employeeCode,
      fullName: teacher.fullName,
      phone: teacher.phone ?? "",
      email: teacher.email ?? "",
      joinedOn: teacher.joinedOn ?? "",
    });
  }

  async function submitForm(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    if (!form) return;
    setErrors({});
    setBanner(null);
    setSaving(true);
    try {
      if (form.id === undefined) {
        await createTeacher({
          employeeCode: form.employeeCode.trim(),
          fullName: form.fullName.trim(),
          ...(form.phone.trim() === "" ? {} : { phone: form.phone.trim() }),
          ...(form.email.trim() === "" ? {} : { email: form.email.trim() }),
          ...(form.joinedOn === "" ? {} : { joinedOn: form.joinedOn }),
        });
        toast.success(t("teachers.created"));
      } else {
        await updateTeacher(form.id, {
          version: form.version ?? 1,
          employeeCode: form.employeeCode.trim(),
          fullName: form.fullName.trim(),
          phone: form.phone.trim() === "" ? null : form.phone.trim(),
          email: form.email.trim() === "" ? null : form.email.trim(),
          joinedOn: form.joinedOn === "" ? null : form.joinedOn,
        });
        toast.success(t("teachers.saved"));
      }
      setForm(null);
      await invalidate();
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.status === 422 && error.fieldErrors) {
          setErrors(error.fieldErrors);
        } else if (error.status === 409) {
          setBanner(error.message || t("api.conflict"));
        } else if (error.status === 403) {
          setBanner(t("api.noPermission"));
        } else {
          setBanner(t("api.unexpected"));
        }
      } else {
        setBanner(t("api.unexpected"));
      }
    } finally {
      setSaving(false);
    }
  }

  const data = teachersQuery.data;
  const items = data?.items ?? [];
  const total = data?.totalItems ?? 0;
  const hasFilters = searchParam !== "" || statusParam !== "all";

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-text">
            {t("teachers.title")}
          </h1>
          <p className="mt-1 text-text-muted">{t("teachers.description")}</p>
        </div>
        {canWrite ? (
          <Button onClick={openCreate}>{t("teachers.new")}</Button>
        ) : null}
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          id="teacher-search"
          label={t("teachers.search")}
          placeholder={t("teachers.searchPlaceholder")}
          value={searchInput}
          onChange={(event) => setSearchInput(event.target.value)}
          type="search"
        />
        <Select
          id="teacher-status"
          label={t("teachers.statusFilter")}
          value={statusParam}
          onValueChange={(value) =>
            updateParams({
              status: value === "all" ? undefined : value,
              page: undefined,
            })
          }
          options={[
            { value: "all", label: t("teachers.status.all") },
            { value: "active", label: t("teachers.status.active") },
            { value: "inactive", label: t("teachers.status.inactive") },
          ]}
        />
      </div>

      {teachersQuery.isLoading ? (
        <div className="flex flex-col gap-2" aria-busy="true">
          <Skeleton variant="text" />
          <Skeleton variant="row" />
          <Skeleton variant="row" />
        </div>
      ) : teachersQuery.isError ? (
        <ErrorState
          title={t("teachers.title")}
          description={t("teachers.error")}
          requestId={
            teachersQuery.error instanceof ApiError
              ? teachersQuery.error.requestId
              : undefined
          }
          retryLabel={t("common.retry")}
          onRetry={() => void teachersQuery.refetch()}
        />
      ) : items.length === 0 ? (
        <EmptyState
          title={
            hasFilters ? t("teachers.noResults") : t("teachers.emptyTitle")
          }
          description={hasFilters ? undefined : t("teachers.emptyDescription")}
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
                {t("teachers.clearFilters")}
              </Button>
            ) : canWrite ? (
              <Button onClick={openCreate}>{t("teachers.new")}</Button>
            ) : undefined
          }
        />
      ) : (
        <>
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">{t("teachers.title")}</caption>
              <thead className="bg-surface-2 text-text-muted">
                <tr>
                  <th scope="col" className="px-4 py-2 font-medium">
                    {t("teachers.columns.employeeCode")}
                  </th>
                  <th scope="col" className="px-4 py-2 font-medium">
                    {t("teachers.columns.name")}
                  </th>
                  <th scope="col" className="px-4 py-2 font-medium">
                    {t("teachers.columns.phone")}
                  </th>
                  <th scope="col" className="px-4 py-2 font-medium">
                    {t("teachers.columns.joinedOn")}
                  </th>
                  <th scope="col" className="px-4 py-2 font-medium">
                    {t("teachers.columns.status")}
                  </th>
                  <th scope="col" className="px-4 py-2 text-right font-medium">
                    {t("teachers.columns.actions")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {items.map((teacher) => (
                  <tr
                    key={teacher.id}
                    className="border-t border-border align-middle"
                  >
                    <td className="px-4 py-2 font-mono text-text-muted">
                      {teacher.employeeCode}
                    </td>
                    <th scope="row" className="px-4 py-2 font-medium text-text">
                      <Link
                        href={`/app/teachers/${teacher.id}`}
                        className="underline-offset-2 hover:underline"
                      >
                        {teacher.fullName}
                      </Link>
                    </th>
                    <td className="px-4 py-2 text-text-muted">
                      {teacher.phone ?? "—"}
                    </td>
                    <td className="px-4 py-2 text-text-muted">
                      {teacher.joinedOn ?? "—"}
                    </td>
                    <td className="px-4 py-2">
                      <StatusBadge variant={statusVariant(teacher.status)}>
                        {t(`teachers.status.${teacher.status}`)}
                      </StatusBadge>
                    </td>
                    <td className="px-4 py-2">
                      <div className="flex items-center justify-end gap-2">
                        <Link
                          href={`/app/teachers/${teacher.id}`}
                          className={buttonVariants({
                            size: "sm",
                            variant: "ghost",
                          })}
                        >
                          {t("teachers.view")}
                        </Link>
                        {canWrite ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => openEdit(teacher)}
                          >
                            {t("teachers.edit")}
                          </Button>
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
              showing: t("teachers.pagination.showing"),
              previous: t("teachers.pagination.previous"),
              next: t("teachers.pagination.next"),
            }}
          />
        </>
      )}

      <Dialog
        open={form !== null}
        onOpenChange={(open) => {
          if (!open) setForm(null);
        }}
      >
        <DialogContent
          title={
            form?.id === undefined ? t("teachers.new") : t("teachers.editTitle")
          }
          closeLabel={t("common.close")}
        >
          <form
            className="flex flex-col gap-4"
            onSubmit={(event) => void submitForm(event)}
          >
            {banner ? <Alert variant="danger">{banner}</Alert> : null}
            <TextField
              id="teacher-code"
              label={t("teachers.columns.employeeCode")}
              value={form?.employeeCode ?? ""}
              maxLength={32}
              onChange={(event) =>
                setForm((prev) =>
                  prev ? { ...prev, employeeCode: event.target.value } : prev,
                )
              }
              error={errors.employeeCode}
            />
            <TextField
              id="teacher-name"
              label={t("teachers.columns.name")}
              value={form?.fullName ?? ""}
              maxLength={150}
              onChange={(event) =>
                setForm((prev) =>
                  prev ? { ...prev, fullName: event.target.value } : prev,
                )
              }
              error={errors.fullName}
            />
            <TextField
              id="teacher-phone"
              label={t("teachers.columns.phone")}
              value={form?.phone ?? ""}
              onChange={(event) =>
                setForm((prev) =>
                  prev ? { ...prev, phone: event.target.value } : prev,
                )
              }
              error={errors.phone}
            />
            <TextField
              id="teacher-email"
              label={t("teachers.columns.email")}
              type="email"
              value={form?.email ?? ""}
              onChange={(event) =>
                setForm((prev) =>
                  prev ? { ...prev, email: event.target.value } : prev,
                )
              }
              error={errors.email}
            />
            <TextField
              id="teacher-joined"
              label={t("teachers.columns.joinedOn")}
              type="date"
              value={form?.joinedOn ?? ""}
              onChange={(event) =>
                setForm((prev) =>
                  prev ? { ...prev, joinedOn: event.target.value } : prev,
                )
              }
              error={errors.joinedOn}
            />
            <div className="flex justify-end gap-3">
              <DialogClose asChild>
                <Button type="button" variant="secondary">
                  {t("common.cancel")}
                </Button>
              </DialogClose>
              <Button type="submit" loading={saving}>
                {t("common.save")}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function TeachersPage() {
  return (
    <React.Suspense fallback={null}>
      <TeachersView />
    </React.Suspense>
  );
}
