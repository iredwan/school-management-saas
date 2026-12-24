"use client";

import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";
import type { AcademicYear } from "@sms/contracts/academics";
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
  createAcademicYear,
  deleteAcademicYear,
  setCurrentAcademicYear,
  updateAcademicYear,
  useAcademicsInvalidation,
  useAcademicYears,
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

const dateFormatter = (locale: string) =>
  new Intl.DateTimeFormat(locale === "bn" ? "bn-BD" : "en-GB", {
    dateStyle: "medium",
    timeZone: "UTC",
  });

const STATUS_BADGE = {
  planned: "info",
  active: "success",
  closed: "neutral",
} as const;

interface YearForm {
  readonly id?: string;
  readonly name: string;
  readonly startsOn: string;
  readonly endsOn: string;
  readonly status: "planned" | "active" | "closed";
}

function AcademicYearsView() {
  const t = useTranslations();
  const locale = useLocale();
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
      nextQuery === ""
        ? "/app/academic-years"
        : `/app/academic-years?${nextQuery}`,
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

  const yearsQuery = useAcademicYears({
    page,
    pageSize: PAGE_SIZE,
    ...(searchParam === "" ? {} : { search: searchParam }),
  });

  const [form, setForm] = React.useState<YearForm | null>(null);
  const [feedback, setFeedback] = React.useState<FormFeedback>(NO_FEEDBACK);
  const [saving, setSaving] = React.useState(false);

  const [confirm, setConfirm] = React.useState<{
    readonly kind: "current" | "close" | "delete";
    readonly year: AcademicYear;
  } | null>(null);
  const [confirmBusy, setConfirmBusy] = React.useState(false);

  const format = dateFormatter(locale);

  function openCreate(): void {
    setFeedback(NO_FEEDBACK);
    setForm({
      name: "",
      startsOn: "",
      endsOn: "",
      status: "planned",
    });
  }

  function openEdit(year: AcademicYear): void {
    setFeedback(NO_FEEDBACK);
    setForm({
      id: year.id,
      name: year.name,
      startsOn: year.startsOn,
      endsOn: year.endsOn,
      status: year.status,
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
        errors: { name: t("academics.years.errors.name") },
      });
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(form.startsOn)) {
      setFeedback({
        banner: null,
        errors: { startsOn: t("academics.years.errors.startsOn") },
      });
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(form.endsOn)) {
      setFeedback({
        banner: null,
        errors: { endsOn: t("academics.years.errors.endsOn") },
      });
      return;
    }
    if (form.startsOn >= form.endsOn) {
      setFeedback({
        banner: null,
        errors: { endsOn: t("academics.years.errors.range") },
      });
      return;
    }
    setSaving(true);
    try {
      if (form.id === undefined) {
        await createAcademicYear({
          name,
          startsOn: form.startsOn,
          endsOn: form.endsOn,
        });
        toast.success(t("academics.years.created"));
      } else {
        await updateAcademicYear(form.id, {
          name,
          startsOn: form.startsOn,
          endsOn: form.endsOn,
          status: form.status,
        });
        toast.success(t("academics.years.saved"));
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
      if (confirm.kind === "current") {
        await setCurrentAcademicYear(confirm.year.id);
        toast.success(t("academics.years.currentSet"));
      } else if (confirm.kind === "close") {
        await updateAcademicYear(confirm.year.id, { status: "closed" });
        toast.success(t("academics.years.closed"));
      } else {
        await deleteAcademicYear(confirm.year.id);
        toast.success(t("academics.years.deleted"));
      }
      setConfirm(null);
      await invalidate();
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) {
        toast.error(t("api.conflict"));
      } else if (error instanceof ApiError && error.status === 409) {
        toast.error(error.message || t("api.conflict"));
      } else {
        toast.error(t("api.unexpected"));
      }
    } finally {
      setConfirmBusy(false);
    }
  }

  const data = yearsQuery.data;
  const items = data?.items ?? [];
  const total = data?.totalItems ?? 0;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-text">
            {t("academics.years.title")}
          </h1>
          <p className="mt-1 text-text-muted">
            {t("academics.years.description")}
          </p>
        </div>
        {canManage ? (
          <Button onClick={openCreate}>{t("academics.years.new")}</Button>
        ) : null}
      </div>

      <TextField
        id="year-search"
        label={t("academics.common.search")}
        placeholder={t("academics.years.searchPlaceholder")}
        value={searchInput}
        onChange={(event) => setSearchInput(event.target.value)}
        type="search"
      />

      {yearsQuery.isLoading ? (
        <div className="flex flex-col gap-2" aria-busy="true">
          <Skeleton variant="text" />
          <Skeleton variant="row" />
          <Skeleton variant="row" />
        </div>
      ) : yearsQuery.isError ? (
        <ErrorState
          title={t("academics.years.title")}
          description={t("academics.common.error")}
          requestId={
            yearsQuery.error instanceof ApiError
              ? yearsQuery.error.requestId
              : undefined
          }
          retryLabel={t("common.retry")}
          onRetry={() => void yearsQuery.refetch()}
        />
      ) : items.length === 0 ? (
        <EmptyState
          title={
            searchParam === ""
              ? t("academics.years.emptyTitle")
              : t("academics.common.noResults")
          }
          description={
            searchParam === ""
              ? t("academics.years.emptyDescription")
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
              <Button onClick={openCreate}>{t("academics.years.new")}</Button>
            ) : undefined
          }
        />
      ) : (
        <>
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">
                {t("academics.years.title")}
              </caption>
              <thead className="bg-surface-2 text-text-muted">
                <tr>
                  <th scope="col" className="px-4 py-2 font-medium">
                    {t("academics.common.columns.name")}
                  </th>
                  <th scope="col" className="px-4 py-2 font-medium">
                    {t("academics.years.columns.startsOn")}
                  </th>
                  <th scope="col" className="px-4 py-2 font-medium">
                    {t("academics.years.columns.endsOn")}
                  </th>
                  <th scope="col" className="px-4 py-2 font-medium">
                    {t("academics.years.columns.status")}
                  </th>
                  <th scope="col" className="px-4 py-2 text-right font-medium">
                    {t("academics.common.columns.actions")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {items.map((year) => (
                  <tr
                    key={year.id}
                    className="border-t border-border align-middle"
                  >
                    <th scope="row" className="px-4 py-2 font-medium text-text">
                      <span className="flex flex-wrap items-center gap-2">
                        {year.name}
                        {year.isCurrent ? (
                          <StatusBadge variant="success">
                            {t("academics.years.current")}
                          </StatusBadge>
                        ) : null}
                      </span>
                    </th>
                    <td className="px-4 py-2 text-text-muted">
                      {format.format(new Date(`${year.startsOn}T00:00:00Z`))}
                    </td>
                    <td className="px-4 py-2 text-text-muted">
                      {format.format(new Date(`${year.endsOn}T00:00:00Z`))}
                    </td>
                    <td className="px-4 py-2">
                      <StatusBadge variant={STATUS_BADGE[year.status]}>
                        {t(`academics.years.statuses.${year.status}`)}
                      </StatusBadge>
                    </td>
                    <td className="px-4 py-2">
                      <div className="flex flex-wrap items-center justify-end gap-2">
                        {canManage ? (
                          <>
                            {!year.isCurrent ? (
                              <Button
                                size="sm"
                                variant="secondary"
                                onClick={() =>
                                  setConfirm({ kind: "current", year })
                                }
                              >
                                {t("academics.years.setCurrent")}
                              </Button>
                            ) : null}
                            {year.status !== "closed" ? (
                              <Button
                                size="sm"
                                variant="secondary"
                                onClick={() =>
                                  setConfirm({ kind: "close", year })
                                }
                              >
                                {t("academics.common.deactivate")}
                              </Button>
                            ) : null}
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => openEdit(year)}
                            >
                              {t("academics.common.edit")}
                            </Button>
                            {year.isReferenced ? (
                              <InUseHint
                                reason={t("academics.years.inUseReason")}
                              />
                            ) : (
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() =>
                                  setConfirm({ kind: "delete", year })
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
              ? t("academics.years.new")
              : t("academics.years.editTitle")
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
              id="year-name"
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
              id="year-starts-on"
              type="date"
              label={t("academics.years.columns.startsOn")}
              value={form?.startsOn ?? ""}
              onChange={(event) =>
                setForm((prev) =>
                  prev ? { ...prev, startsOn: event.target.value } : prev,
                )
              }
              error={feedback.errors.startsOn}
            />
            <TextField
              id="year-ends-on"
              type="date"
              label={t("academics.years.columns.endsOn")}
              value={form?.endsOn ?? ""}
              onChange={(event) =>
                setForm((prev) =>
                  prev ? { ...prev, endsOn: event.target.value } : prev,
                )
              }
              error={feedback.errors.endsOn}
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
          confirm?.kind === "current"
            ? t("academics.years.setCurrentTitle")
            : confirm?.kind === "close"
              ? t("academics.years.closeTitle")
              : t("academics.years.deleteTitle")
        }
        description={
          confirm?.kind === "current"
            ? t("academics.years.setCurrentDescription", {
                name: confirm.year.name,
              })
            : confirm?.kind === "close"
              ? t("academics.years.closeDescription", {
                  name: confirm.year.name,
                })
              : t("academics.years.deleteDescription", {
                  name: confirm?.year.name ?? "",
                })
        }
        confirmLabel={
          confirm?.kind === "current"
            ? t("academics.years.setCurrent")
            : confirm?.kind === "close"
              ? t("academics.common.deactivate")
              : t("academics.common.delete")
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

export default function AcademicYearsPage() {
  return (
    <React.Suspense fallback={null}>
      <AcademicYearsView />
    </React.Suspense>
  );
}
