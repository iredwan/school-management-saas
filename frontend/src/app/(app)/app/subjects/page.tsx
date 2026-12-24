"use client";

import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { Subject } from "@sms/contracts/academics";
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
  createSubject,
  deleteSubject,
  updateSubject,
  useAcademicsInvalidation,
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

interface SubjectForm {
  readonly id?: string;
  readonly name: string;
  readonly code: string;
}

function SubjectsView() {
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
      nextQuery === "" ? "/app/subjects" : `/app/subjects?${nextQuery}`,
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

  const subjectsQuery = useSubjects({
    page,
    pageSize: PAGE_SIZE,
    ...(searchParam === "" ? {} : { search: searchParam }),
  });

  const [form, setForm] = React.useState<SubjectForm | null>(null);
  const [feedback, setFeedback] = React.useState<FormFeedback>(NO_FEEDBACK);
  const [saving, setSaving] = React.useState(false);
  const [confirm, setConfirm] = React.useState<{
    readonly kind: "delete" | "toggle";
    readonly subject: Subject;
  } | null>(null);
  const [confirmBusy, setConfirmBusy] = React.useState(false);

  function openCreate(): void {
    setFeedback(NO_FEEDBACK);
    setForm({ name: "", code: "" });
  }

  function openEdit(subject: Subject): void {
    setFeedback(NO_FEEDBACK);
    setForm({ id: subject.id, name: subject.name, code: subject.code });
  }

  async function submitForm(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    if (!form) return;
    setFeedback(NO_FEEDBACK);
    const name = form.name.trim();
    const code = form.code.trim();
    if (name.length === 0) {
      setFeedback({
        banner: null,
        errors: { name: t("academics.subjects.errors.name") },
      });
      return;
    }
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(code)) {
      setFeedback({
        banner: null,
        errors: { code: t("academics.subjects.errors.code") },
      });
      return;
    }
    setSaving(true);
    try {
      if (form.id === undefined) {
        await createSubject({ name, code });
        toast.success(t("academics.subjects.created"));
      } else {
        await updateSubject(form.id, { name, code });
        toast.success(t("academics.subjects.saved"));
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
        await deleteSubject(confirm.subject.id);
        toast.success(t("academics.subjects.deleted"));
      } else {
        const next = !confirm.subject.isActive;
        await updateSubject(confirm.subject.id, { isActive: next });
        toast.success(
          next
            ? t("academics.subjects.activated")
            : t("academics.subjects.deactivated"),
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

  const data = subjectsQuery.data;
  const items = data?.items ?? [];
  const total = data?.totalItems ?? 0;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-text">
            {t("academics.subjects.title")}
          </h1>
          <p className="mt-1 text-text-muted">
            {t("academics.subjects.description")}
          </p>
        </div>
        {canManage ? (
          <Button onClick={openCreate}>{t("academics.subjects.new")}</Button>
        ) : null}
      </div>

      <TextField
        id="subject-search"
        label={t("academics.common.search")}
        placeholder={t("academics.subjects.searchPlaceholder")}
        value={searchInput}
        onChange={(event) => setSearchInput(event.target.value)}
        type="search"
      />

      {subjectsQuery.isLoading ? (
        <div className="flex flex-col gap-2" aria-busy="true">
          <Skeleton variant="text" />
          <Skeleton variant="row" />
          <Skeleton variant="row" />
        </div>
      ) : subjectsQuery.isError ? (
        <ErrorState
          title={t("academics.subjects.title")}
          description={t("academics.common.error")}
          requestId={
            subjectsQuery.error instanceof ApiError
              ? subjectsQuery.error.requestId
              : undefined
          }
          retryLabel={t("common.retry")}
          onRetry={() => void subjectsQuery.refetch()}
        />
      ) : items.length === 0 ? (
        <EmptyState
          title={
            searchParam === ""
              ? t("academics.subjects.emptyTitle")
              : t("academics.common.noResults")
          }
          description={
            searchParam === ""
              ? t("academics.subjects.emptyDescription")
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
              <Button onClick={openCreate}>
                {t("academics.subjects.new")}
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">
                {t("academics.subjects.title")}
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
                    {t("academics.common.columns.status")}
                  </th>
                  <th scope="col" className="px-4 py-2 text-right font-medium">
                    {t("academics.common.columns.actions")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {items.map((subject) => (
                  <tr
                    key={subject.id}
                    className="border-t border-border align-middle"
                  >
                    <th scope="row" className="px-4 py-2 font-medium text-text">
                      {subject.name}
                    </th>
                    <td className="px-4 py-2 text-text-muted">
                      {subject.code}
                    </td>
                    <td className="px-4 py-2">
                      <StatusBadge
                        variant={subject.isActive ? "success" : "neutral"}
                      >
                        {subject.isActive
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
                              onClick={() => openEdit(subject)}
                            >
                              {t("academics.common.edit")}
                            </Button>
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() =>
                                setConfirm({ kind: "toggle", subject })
                              }
                            >
                              {subject.isActive
                                ? t("academics.common.deactivate")
                                : t("academics.common.activate")}
                            </Button>
                            {subject.isReferenced ? (
                              <InUseHint
                                reason={t("academics.common.inUseReason")}
                              />
                            ) : (
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() =>
                                  setConfirm({ kind: "delete", subject })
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
              ? t("academics.subjects.new")
              : t("academics.subjects.editTitle")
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
              id="subject-name"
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
              id="subject-code"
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

      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(open) => {
          if (!open) setConfirm(null);
        }}
        title={
          confirm?.kind === "delete"
            ? t("academics.subjects.deleteTitle")
            : confirm?.subject.isActive
              ? t("academics.subjects.deactivateTitle")
              : t("academics.subjects.activateTitle")
        }
        description={
          confirm?.kind === "delete"
            ? t("academics.subjects.deleteDescription", {
                name: confirm.subject.name,
              })
            : confirm?.subject.isActive
              ? t("academics.subjects.deactivateDescription", {
                  name: confirm?.subject.name ?? "",
                })
              : t("academics.subjects.activateDescription", {
                  name: confirm?.subject.name ?? "",
                })
        }
        confirmLabel={
          confirm?.kind === "delete"
            ? t("academics.common.delete")
            : confirm?.subject.isActive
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

export default function SubjectsPage() {
  return (
    <React.Suspense fallback={null}>
      <SubjectsView />
    </React.Suspense>
  );
}
