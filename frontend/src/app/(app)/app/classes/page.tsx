"use client";

import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { Class } from "@sms/contracts/academics";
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
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { TextField } from "@/components/ui/text-field";
import {
  assignClassSubject,
  createClass,
  deleteClass,
  unassignClassSubject,
  updateClass,
  useAcademicsInvalidation,
  useClassSubjects,
  useClasses,
  useSubjects,
} from "@/features/academics/api";
import {
  InUseHint,
  ListPagination,
  NO_FEEDBACK,
  formFeedback,
  useCanManageAcademics,
  type FormFeedback,
} from "@/features/academics/ui";
import { ApiError } from "@/lib/api/client";

const PAGE_SIZE = 25;

interface ClassForm {
  readonly id?: string;
  readonly name: string;
  readonly code: string;
  readonly sortOrder: string;
}

function SubjectsDialog({
  classRow,
  onClose,
}: {
  readonly classRow: Class;
  readonly onClose: () => void;
}) {
  const t = useTranslations();
  const invalidate = useAcademicsInvalidation();
  const assignedQuery = useClassSubjects(classRow.id);
  const subjectsQuery = useSubjects({ pageSize: 100, sortBy: "name" });
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  const assignedIds = new Set(
    (assignedQuery.data?.items ?? []).map((subject) => subject.id),
  );

  async function toggle(subjectId: string, assigned: boolean): Promise<void> {
    setBusyId(subjectId);
    setError(null);
    try {
      if (assigned) {
        await unassignClassSubject(classRow.id, subjectId);
      } else {
        await assignClassSubject(classRow.id, { subjectId });
      }
      await invalidate();
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 403) {
        setError(t("api.noPermission"));
      } else if (caught instanceof ApiError && caught.status === 409) {
        setError(caught.message || t("api.conflict"));
      } else {
        setError(t("api.unexpected"));
      }
    } finally {
      setBusyId(null);
    }
  }

  const loading = assignedQuery.isLoading || subjectsQuery.isLoading;
  const failed = assignedQuery.isError || subjectsQuery.isError;
  const subjects = subjectsQuery.data?.items ?? [];

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        title={t("academics.classes.subjectsTitle", { name: classRow.name })}
        description={t("academics.classes.subjectsDescription")}
        closeLabel={t("common.close")}
      >
        {error ? <Alert variant="danger">{error}</Alert> : null}
        {loading ? (
          <div className="flex flex-col gap-2" aria-busy="true">
            <Skeleton variant="row" />
            <Skeleton variant="row" />
          </div>
        ) : failed ? (
          <ErrorState
            title={t("academics.classes.subjectsTitle", {
              name: classRow.name,
            })}
            description={t("academics.common.error")}
            retryLabel={t("common.retry")}
            onRetry={() => {
              void assignedQuery.refetch();
              void subjectsQuery.refetch();
            }}
          />
        ) : subjects.length === 0 ? (
          <EmptyState
            title={t("academics.subjects.emptyTitle")}
            description={t("academics.subjects.emptyDescription")}
          />
        ) : (
          <ul className="flex max-h-80 flex-col gap-2 overflow-y-auto">
            {subjects.map((subject) => {
              const assigned = assignedIds.has(subject.id);
              return (
                <li
                  key={subject.id}
                  className="flex items-center justify-between gap-3 rounded-md border border-border px-3 py-2"
                >
                  <span className="text-sm text-text">
                    {subject.name}{" "}
                    <span className="text-text-subtle">({subject.code})</span>
                    {!subject.isActive ? (
                      <StatusBadge variant="neutral" className="ml-2">
                        {t("academics.common.inactive")}
                      </StatusBadge>
                    ) : null}
                  </span>
                  <Button
                    size="sm"
                    variant={assigned ? "secondary" : "primary"}
                    loading={busyId === subject.id}
                    onClick={() => void toggle(subject.id, assigned)}
                  >
                    {assigned
                      ? t("academics.classes.unassign")
                      : t("academics.classes.assign")}
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
        <div className="mt-6 flex justify-end">
          <DialogClose asChild>
            <Button variant="secondary">{t("common.close")}</Button>
          </DialogClose>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function ClassesView() {
  const t = useTranslations();
  const router = useRouter();
  const searchParams = useSearchParams();
  const invalidate = useAcademicsInvalidation();
  const canManage = useCanManageAcademics();

  const page = Math.max(1, Number(searchParams.get("page") ?? "1") || 1);
  const searchParam = searchParams.get("search") ?? "";
  const [searchInput, setSearchInput] = React.useState(searchParam);

  function updateParams(patch: Record<string, string | undefined>): void {
    const params = new URLSearchParams(searchParams.toString());
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined || value === "") params.delete(key);
      else params.set(key, value);
    }
    const nextQuery = params.toString();
    router.replace(
      nextQuery === "" ? "/app/classes" : `/app/classes?${nextQuery}`,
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

  const classesQuery = useClasses({
    page,
    pageSize: PAGE_SIZE,
    sortBy: "sortOrder",
    sortOrder: "asc",
    ...(searchParam === "" ? {} : { search: searchParam }),
  });

  const [form, setForm] = React.useState<ClassForm | null>(null);
  const [feedback, setFeedback] = React.useState<FormFeedback>(NO_FEEDBACK);
  const [saving, setSaving] = React.useState(false);
  const [subjectsFor, setSubjectsFor] = React.useState<Class | null>(null);
  const [confirm, setConfirm] = React.useState<{
    readonly kind: "delete" | "toggle";
    readonly classRow: Class;
  } | null>(null);
  const [confirmBusy, setConfirmBusy] = React.useState(false);

  function openCreate(): void {
    setFeedback(NO_FEEDBACK);
    setForm({ name: "", code: "", sortOrder: "0" });
  }

  function openEdit(classRow: Class): void {
    setFeedback(NO_FEEDBACK);
    setForm({
      id: classRow.id,
      name: classRow.name,
      code: classRow.code,
      sortOrder: String(classRow.sortOrder),
    });
  }

  async function submitForm(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    if (!form) return;
    setFeedback(NO_FEEDBACK);
    const name = form.name.trim();
    const code = form.code.trim();
    const sortOrder = Number(form.sortOrder);
    if (name.length === 0) {
      setFeedback({
        banner: null,
        errors: { name: t("academics.classes.errors.name") },
      });
      return;
    }
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(code)) {
      setFeedback({
        banner: null,
        errors: { code: t("academics.classes.errors.code") },
      });
      return;
    }
    if (!Number.isInteger(sortOrder) || sortOrder < 0 || sortOrder > 1000) {
      setFeedback({
        banner: null,
        errors: { sortOrder: t("academics.classes.errors.sortOrder") },
      });
      return;
    }
    setSaving(true);
    try {
      if (form.id === undefined) {
        await createClass({ name, code, sortOrder });
        toast.success(t("academics.classes.created"));
      } else {
        await updateClass(form.id, { name, code, sortOrder });
        toast.success(t("academics.classes.saved"));
      }
      setForm(null);
      await invalidate();
    } catch (error) {
      setFeedback(
        formFeedback(error, {
          conflict: t("api.conflict"),
          forbidden: t("api.noPermission"),
          unexpected: t("api.unexpected"),
        }),
      );
    } finally {
      setSaving(false);
    }
  }

  async function runConfirm(): Promise<void> {
    if (!confirm) return;
    setConfirmBusy(true);
    try {
      if (confirm.kind === "delete") {
        await deleteClass(confirm.classRow.id);
        toast.success(t("academics.classes.deleted"));
      } else {
        const next = !confirm.classRow.isActive;
        await updateClass(confirm.classRow.id, { isActive: next });
        toast.success(
          next
            ? t("academics.classes.activated")
            : t("academics.classes.deactivated"),
        );
      }
      setConfirm(null);
      await invalidate();
    } catch (error) {
      if (
        error instanceof ApiError &&
        (error.status === 409 || error.status === 404)
      ) {
        toast.error(error.message || t("api.conflict"));
      } else {
        toast.error(t("api.unexpected"));
      }
    } finally {
      setConfirmBusy(false);
    }
  }

  const data = classesQuery.data;
  const items = data?.items ?? [];
  const total = data?.totalItems ?? 0;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-text">
            {t("academics.classes.title")}
          </h1>
          <p className="mt-1 text-text-muted">
            {t("academics.classes.description")}
          </p>
        </div>
        {canManage ? (
          <Button onClick={openCreate}>{t("academics.classes.new")}</Button>
        ) : null}
      </div>

      <TextField
        id="class-search"
        label={t("academics.common.search")}
        placeholder={t("academics.classes.searchPlaceholder")}
        value={searchInput}
        onChange={(event) => setSearchInput(event.target.value)}
        type="search"
      />

      {classesQuery.isLoading ? (
        <div className="flex flex-col gap-2" aria-busy="true">
          <Skeleton variant="text" />
          <Skeleton variant="row" />
          <Skeleton variant="row" />
        </div>
      ) : classesQuery.isError ? (
        <ErrorState
          title={t("academics.classes.title")}
          description={t("academics.common.error")}
          requestId={
            classesQuery.error instanceof ApiError
              ? classesQuery.error.requestId
              : undefined
          }
          retryLabel={t("common.retry")}
          onRetry={() => void classesQuery.refetch()}
        />
      ) : items.length === 0 ? (
        <EmptyState
          title={
            searchParam === ""
              ? t("academics.classes.emptyTitle")
              : t("academics.common.noResults")
          }
          description={
            searchParam === ""
              ? t("academics.classes.emptyDescription")
              : undefined
          }
          action={
            searchParam !== "" ? (
              <Button
                variant="secondary"
                onClick={() => {
                  setSearchInput("");
                  updateParams({ search: undefined, page: undefined });
                }}
              >
                {t("academics.common.clearSearch")}
              </Button>
            ) : canManage ? (
              <Button onClick={openCreate}>{t("academics.classes.new")}</Button>
            ) : undefined
          }
        />
      ) : (
        <>
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">
                {t("academics.classes.title")}
              </caption>
              <thead className="bg-surface-2 text-text-muted">
                <tr>
                  <th scope="col" className="px-4 py-2 font-medium">
                    {t("academics.common.columns.name")}
                  </th>
                  <th scope="col" className="px-4 py-2 font-medium">
                    {t("academics.common.columns.code")}
                  </th>
                  <th scope="col" className="px-4 py-2 font-medium">
                    {t("academics.classes.columns.sortOrder")}
                  </th>
                  <th scope="col" className="px-4 py-2 font-medium">
                    {t("academics.common.columns.status")}
                  </th>
                  <th scope="col" className="px-4 py-2 text-right font-medium">
                    {t("academics.common.columns.actions")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {items.map((classRow) => (
                  <tr
                    key={classRow.id}
                    className="border-t border-border align-middle"
                  >
                    <th scope="row" className="px-4 py-2 font-medium text-text">
                      {classRow.name}
                    </th>
                    <td className="px-4 py-2 text-text-muted">
                      {classRow.code}
                    </td>
                    <td className="px-4 py-2 tabular-nums text-text-muted">
                      {classRow.sortOrder}
                    </td>
                    <td className="px-4 py-2">
                      <StatusBadge
                        variant={classRow.isActive ? "success" : "neutral"}
                      >
                        {classRow.isActive
                          ? t("academics.common.active")
                          : t("academics.common.inactive")}
                      </StatusBadge>
                    </td>
                    <td className="px-4 py-2">
                      <div className="flex flex-wrap items-center justify-end gap-2">
                        {canManage ? (
                          <>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => setSubjectsFor(classRow)}
                            >
                              {t("academics.classes.subjects")}
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => openEdit(classRow)}
                            >
                              {t("academics.common.edit")}
                            </Button>
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() =>
                                setConfirm({ kind: "toggle", classRow })
                              }
                            >
                              {classRow.isActive
                                ? t("academics.common.deactivate")
                                : t("academics.common.activate")}
                            </Button>
                            {classRow.isReferenced ? (
                              <InUseHint
                                reason={t("academics.common.inUseReason")}
                              />
                            ) : (
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() =>
                                  setConfirm({ kind: "delete", classRow })
                                }
                              >
                                {t("academics.common.delete")}
                              </Button>
                            )}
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
            hasFilters={searchParam !== ""}
            onPrevious={() => updateParams({ page: String(page - 1) })}
            onNext={() => updateParams({ page: String(page + 1) })}
            labels={{
              showing: t("academics.common.pagination.showing"),
              previous: t("academics.common.pagination.previous"),
              next: t("academics.common.pagination.next"),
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
            form?.id === undefined
              ? t("academics.classes.new")
              : t("academics.classes.editTitle")
          }
          closeLabel={t("common.close")}
        >
          <form
            className="flex flex-col gap-4"
            onSubmit={(event) => void submitForm(event)}
          >
            {feedback.banner ? (
              <Alert variant="danger">{feedback.banner}</Alert>
            ) : null}
            <TextField
              id="class-name"
              label={t("academics.common.columns.name")}
              value={form?.name ?? ""}
              maxLength={120}
              onChange={(event) =>
                setForm((prev) =>
                  prev ? { ...prev, name: event.target.value } : prev,
                )
              }
              error={feedback.errors.name}
            />
            <TextField
              id="class-code"
              label={t("academics.common.columns.code")}
              value={form?.code ?? ""}
              maxLength={32}
              onChange={(event) =>
                setForm((prev) =>
                  prev ? { ...prev, code: event.target.value } : prev,
                )
              }
              error={feedback.errors.code}
            />
            <TextField
              id="class-sort-order"
              type="number"
              inputMode="numeric"
              min={0}
              max={1000}
              label={t("academics.classes.columns.sortOrder")}
              value={form?.sortOrder ?? "0"}
              onChange={(event) =>
                setForm((prev) =>
                  prev ? { ...prev, sortOrder: event.target.value } : prev,
                )
              }
              error={feedback.errors.sortOrder}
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

      {subjectsFor ? (
        <SubjectsDialog
          classRow={subjectsFor}
          onClose={() => setSubjectsFor(null)}
        />
      ) : null}

      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(open) => {
          if (!open) setConfirm(null);
        }}
        title={
          confirm?.kind === "delete"
            ? t("academics.classes.deleteTitle")
            : confirm?.classRow.isActive
              ? t("academics.classes.deactivateTitle")
              : t("academics.classes.activateTitle")
        }
        description={
          confirm?.kind === "delete"
            ? t("academics.classes.deleteDescription", {
                name: confirm.classRow.name,
              })
            : confirm?.classRow.isActive
              ? t("academics.classes.deactivateDescription", {
                  name: confirm?.classRow.name ?? "",
                })
              : t("academics.classes.activateDescription", {
                  name: confirm?.classRow.name ?? "",
                })
        }
        confirmLabel={
          confirm?.kind === "delete"
            ? t("academics.common.delete")
            : confirm?.classRow.isActive
              ? t("academics.common.deactivate")
              : t("academics.common.activate")
        }
        cancelLabel={t("common.cancel")}
        onConfirm={() => void runConfirm()}
        loading={confirmBusy}
        destructive={confirm?.kind === "delete"}
        closeLabel={t("common.close")}
      />
    </div>
  );
}

export default function ClassesPage() {
  return (
    <React.Suspense fallback={null}>
      <ClassesView />
    </React.Suspense>
  );
}
