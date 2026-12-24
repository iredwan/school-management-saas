"use client";

import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { Section } from "@sms/contracts/academics";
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
  createSection,
  deleteSection,
  updateSection,
  useAcademicsInvalidation,
  useClasses,
  useSections,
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

interface SectionForm {
  readonly id?: string;
  readonly classId: string;
  readonly name: string;
  readonly capacity: string;
}

function SectionsView() {
  const t = useTranslations();
  const router = useRouter();
  const searchParams = useSearchParams();
  const invalidate = useAcademicsInvalidation();
  const canManage = useCanManageAcademics();

  const page = Math.max(1, Number(searchParams.get("page") ?? "1") || 1);
  const classFilter = searchParams.get("classId") ?? "";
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
      nextQuery === "" ? "/app/sections" : `/app/sections?${nextQuery}`,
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

  const classesQuery = useClasses({ pageSize: 100, sortBy: "sortOrder" });
  const sectionsQuery = useSections({
    page,
    pageSize: PAGE_SIZE,
    ...(classFilter === "" ? {} : { classId: classFilter }),
    ...(searchParam === "" ? {} : { search: searchParam }),
  });

  const [form, setForm] = React.useState<SectionForm | null>(null);
  const [feedback, setFeedback] = React.useState<FormFeedback>(NO_FEEDBACK);
  const [saving, setSaving] = React.useState(false);
  const [confirm, setConfirm] = React.useState<{
    readonly kind: "delete" | "toggle";
    readonly section: Section;
  } | null>(null);
  const [confirmBusy, setConfirmBusy] = React.useState(false);

  const classOptions = (classesQuery.data?.items ?? []).map((classRow) => ({
    value: classRow.id,
    label: `${classRow.name} (${classRow.code})`,
  }));
  const filterOptions = [
    { value: "__all", label: t("academics.common.all") },
    ...classOptions,
  ];

  function openCreate(): void {
    setFeedback(NO_FEEDBACK);
    setForm({
      classId:
        classFilter !== "" ? classFilter : (classOptions[0]?.value ?? ""),
      name: "",
      capacity: "",
    });
  }

  function openEdit(section: Section): void {
    setFeedback(NO_FEEDBACK);
    setForm({
      id: section.id,
      classId: section.classId,
      name: section.name,
      capacity: section.capacity === null ? "" : String(section.capacity),
    });
  }

  async function submitForm(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    if (!form) return;
    setFeedback(NO_FEEDBACK);
    const name = form.name.trim();
    if (name.length === 0) {
      setFeedback({
        banner: null,
        errors: { name: t("academics.sections.errors.name") },
      });
      return;
    }
    if (form.classId === "") {
      setFeedback({
        banner: null,
        errors: { classId: t("academics.sections.errors.classId") },
      });
      return;
    }
    const capacityText = form.capacity.trim();
    let capacity: number | null = null;
    if (capacityText !== "") {
      const parsed = Number(capacityText);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 500) {
        setFeedback({
          banner: null,
          errors: { capacity: t("academics.sections.errors.capacity") },
        });
        return;
      }
      capacity = parsed;
    }
    setSaving(true);
    try {
      if (form.id === undefined) {
        await createSection({
          classId: form.classId,
          name,
          capacity,
        });
        toast.success(t("academics.sections.created"));
      } else {
        await updateSection(form.id, { name, capacity });
        toast.success(t("academics.sections.saved"));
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
        await deleteSection(confirm.section.id);
        toast.success(t("academics.sections.deleted"));
      } else {
        const next = !confirm.section.isActive;
        await updateSection(confirm.section.id, { isActive: next });
        toast.success(
          next
            ? t("academics.sections.activated")
            : t("academics.sections.deactivated"),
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

  const data = sectionsQuery.data;
  const items = data?.items ?? [];
  const total = data?.totalItems ?? 0;
  const filtersActive = searchParam !== "" || classFilter !== "";

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-text">
            {t("academics.sections.title")}
          </h1>
          <p className="mt-1 text-text-muted">
            {t("academics.sections.description")}
          </p>
        </div>
        {canManage ? (
          <Button onClick={openCreate}>{t("academics.sections.new")}</Button>
        ) : null}
      </div>

      <div className="flex flex-wrap items-end gap-4">
        <TextField
          id="section-search"
          label={t("academics.common.search")}
          placeholder={t("academics.sections.searchPlaceholder")}
          value={searchInput}
          onChange={(event) => setSearchInput(event.target.value)}
          type="search"
        />
        <Select
          id="section-class-filter"
          label={t("academics.sections.columns.class")}
          value={classFilter === "" ? "__all" : classFilter}
          options={filterOptions}
          onValueChange={(value) =>
            updateParams({
              classId: value === "__all" ? undefined : value,
              page: undefined,
            })
          }
        />
      </div>

      {sectionsQuery.isLoading ? (
        <div className="flex flex-col gap-2" aria-busy="true">
          <Skeleton variant="text" />
          <Skeleton variant="row" />
          <Skeleton variant="row" />
        </div>
      ) : sectionsQuery.isError ? (
        <ErrorState
          title={t("academics.sections.title")}
          description={t("academics.common.error")}
          requestId={
            sectionsQuery.error instanceof ApiError
              ? sectionsQuery.error.requestId
              : undefined
          }
          retryLabel={t("common.retry")}
          onRetry={() => void sectionsQuery.refetch()}
        />
      ) : items.length === 0 ? (
        <EmptyState
          title={
            filtersActive
              ? t("academics.common.noResults")
              : t("academics.sections.emptyTitle")
          }
          description={
            filtersActive ? undefined : t("academics.sections.emptyDescription")
          }
          action={
            filtersActive ? (
              <Button
                variant="secondary"
                onClick={() => {
                  setSearchInput("");
                  updateParams({
                    search: undefined,
                    classId: undefined,
                    page: undefined,
                  });
                }}
              >
                {t("academics.common.clearSearch")}
              </Button>
            ) : canManage ? (
              <Button onClick={openCreate}>
                {t("academics.sections.new")}
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">
                {t("academics.sections.title")}
              </caption>
              <thead className="bg-surface-2 text-text-muted">
                <tr>
                  <th scope="col" className="px-4 py-2 font-medium">
                    {t("academics.sections.columns.class")}
                  </th>
                  <th scope="col" className="px-4 py-2 font-medium">
                    {t("academics.common.columns.name")}
                  </th>
                  <th scope="col" className="px-4 py-2 font-medium">
                    {t("academics.sections.columns.capacity")}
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
                {items.map((section) => (
                  <tr
                    key={section.id}
                    className="border-t border-border align-middle"
                  >
                    <td className="px-4 py-2 text-text-muted">
                      {section.className}
                    </td>
                    <th scope="row" className="px-4 py-2 font-medium text-text">
                      {section.name}
                    </th>
                    <td className="px-4 py-2 tabular-nums text-text-muted">
                      {section.capacity === null ? "—" : section.capacity}
                    </td>
                    <td className="px-4 py-2">
                      <StatusBadge
                        variant={section.isActive ? "success" : "neutral"}
                      >
                        {section.isActive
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
                              onClick={() => openEdit(section)}
                            >
                              {t("academics.common.edit")}
                            </Button>
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() =>
                                setConfirm({ kind: "toggle", section })
                              }
                            >
                              {section.isActive
                                ? t("academics.common.deactivate")
                                : t("academics.common.activate")}
                            </Button>
                            {section.isReferenced ? (
                              <InUseHint
                                reason={t("academics.common.inUseReason")}
                              />
                            ) : (
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() =>
                                  setConfirm({ kind: "delete", section })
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
            hasFilters={filtersActive}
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
              ? t("academics.sections.new")
              : t("academics.sections.editTitle")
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
            {form?.id === undefined ? (
              <Select
                id="section-class"
                label={t("academics.sections.columns.class")}
                value={form?.classId ?? ""}
                options={classOptions}
                placeholder={t("academics.sections.classPlaceholder")}
                emptyText={t("academics.classes.emptyTitle")}
                loading={classesQuery.isLoading}
                onValueChange={(value) =>
                  setForm((prev) => (prev ? { ...prev, classId: value } : prev))
                }
                error={feedback.errors.classId}
              />
            ) : null}
            <TextField
              id="section-name"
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
              id="section-capacity"
              type="number"
              inputMode="numeric"
              min={1}
              max={500}
              label={t("academics.sections.columns.capacity")}
              hint={t("academics.sections.capacityHint")}
              value={form?.capacity ?? ""}
              onChange={(event) =>
                setForm((prev) =>
                  prev ? { ...prev, capacity: event.target.value } : prev,
                )
              }
              error={feedback.errors.capacity}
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
            ? t("academics.sections.deleteTitle")
            : confirm?.section.isActive
              ? t("academics.sections.deactivateTitle")
              : t("academics.sections.activateTitle")
        }
        description={
          confirm?.kind === "delete"
            ? t("academics.sections.deleteDescription", {
                name: confirm.section.name,
              })
            : confirm?.section.isActive
              ? t("academics.sections.deactivateDescription", {
                  name: confirm?.section.name ?? "",
                })
              : t("academics.sections.activateDescription", {
                  name: confirm?.section.name ?? "",
                })
        }
        confirmLabel={
          confirm?.kind === "delete"
            ? t("academics.common.delete")
            : confirm?.section.isActive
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

export default function SectionsPage() {
  return (
    <React.Suspense fallback={null}>
      <SectionsView />
    </React.Suspense>
  );
}
