"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type {
  GenerateInvoicesPreview,
  Invoice,
  InvoiceStatus,
} from "@sms/contracts/fees";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { TextField } from "@/components/ui/text-field";
import {
  useAcademicYears,
  useClasses,
  useSections,
} from "@/features/academics/api";
import { ListPagination } from "@/features/academics/ui";
import {
  createInvoice,
  generateInvoices,
  previewInvoiceGeneration,
  useFeeStructures,
  useFeeTypes,
  useFeesInvalidation,
  useInvoices,
  voidInvoice,
} from "@/features/fees/api";
import { useStudents } from "@/features/students/api";
import { ApiError } from "@/lib/api/client";

const PAGE_SIZE = 25 as const;

function invoiceVariant(
  status: InvoiceStatus,
): "neutral" | "success" | "warning" | "danger" {
  if (status === "paid") return "success";
  if (status === "partially_paid") return "warning";
  if (status === "void") return "danger";
  return "neutral";
}

function InvoicesView() {
  const t = useTranslations();
  const router = useRouter();
  const searchParams = useSearchParams();
  const invalidate = useFeesInvalidation();

  const page = Math.max(1, Number(searchParams.get("page") ?? "1") || 1);
  const search = searchParams.get("search") ?? "";
  const status = searchParams.get("status") ?? "";
  const academicYearId = searchParams.get("academicYearId") ?? "";
  const classId = searchParams.get("classId") ?? "";
  const feeTypeId = searchParams.get("feeTypeId") ?? "";
  const dueFrom = searchParams.get("dueFrom") ?? "";
  const dueTo = searchParams.get("dueTo") ?? "";
  const [searchInput, setSearchInput] = React.useState(search);

  function updateParams(patch: Record<string, string | undefined>): void {
    const params = new URLSearchParams(searchParams.toString());
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined || value === "") params.delete(key);
      else params.set(key, value);
    }
    const next = params.toString();
    router.replace(
      next === "" ? "/app/fees/invoices" : `/app/fees/invoices?${next}`,
    );
  }

  React.useEffect(() => {
    const timer = setTimeout(() => {
      if (searchInput !== search) {
        updateParams({ search: searchInput || undefined, page: undefined });
      }
    }, 300);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchInput]);

  const yearsQuery = useAcademicYears({ pageSize: 100 });
  const classesQuery = useClasses({ pageSize: 100 });
  const feeTypesQuery = useFeeTypes({ pageSize: 100, sortBy: "name" });
  const structuresQuery = useFeeStructures({ pageSize: 100 });
  const studentsQuery = useStudents({ pageSize: 100 });
  const sectionsQuery = useSections({ pageSize: 100 });

  const query = {
    page,
    pageSize: PAGE_SIZE,
    sortBy: "dueDate" as const,
    sortOrder: "desc" as const,
    ...(search === "" ? {} : { search }),
    ...(status === "" ? {} : { status: status as InvoiceStatus }),
    ...(academicYearId === "" ? {} : { academicYearId }),
    ...(classId === "" ? {} : { classId }),
    ...(feeTypeId === "" ? {} : { feeTypeId }),
    ...(dueFrom === "" ? {} : { dueFrom }),
    ...(dueTo === "" ? {} : { dueTo }),
  };
  const invoicesQuery = useInvoices(query);
  const data = invoicesQuery.data;
  const items = data?.items ?? [];
  const total = data?.totalItems ?? 0;
  const hasFilters =
    search !== "" ||
    status !== "" ||
    academicYearId !== "" ||
    classId !== "" ||
    feeTypeId !== "" ||
    dueFrom !== "" ||
    dueTo !== "";

  // Create invoice dialog state
  const [createOpen, setCreateOpen] = React.useState(false);
  const [studentId, setStudentId] = React.useState("");
  const [createFeeTypeId, setCreateFeeTypeId] = React.useState("");
  const [amountDue, setAmountDue] = React.useState("");
  const [discount, setDiscount] = React.useState("");
  const [waiverReason, setWaiverReason] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [dueDate, setDueDate] = React.useState("");
  const [createBusy, setCreateBusy] = React.useState(false);
  const [createError, setCreateError] = React.useState<string | null>(null);

  // Generate dialog state
  const [generateOpen, setGenerateOpen] = React.useState(false);
  const [genStructureId, setGenStructureId] = React.useState("");
  const [genSectionId, setGenSectionId] = React.useState("all");
  const [genDueDate, setGenDueDate] = React.useState("");
  const [genPreview, setGenPreview] =
    React.useState<GenerateInvoicesPreview | null>(null);
  const [genBusy, setGenBusy] = React.useState(false);
  const [genError, setGenError] = React.useState<string | null>(null);

  const [voidTarget, setVoidTarget] = React.useState<Invoice | null>(null);
  const [voidReason, setVoidReason] = React.useState("");
  const [voidBusy, setVoidBusy] = React.useState(false);

  const students = studentsQuery.data?.items ?? [];
  const feeTypes = feeTypesQuery.data?.items ?? [];
  const structures = structuresQuery.data?.items ?? [];
  const activeStructures = structures.filter((item) => item.isActive);
  const sections = sectionsQuery.data?.items ?? [];

  async function submitCreate(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    setCreateError(null);
    setCreateBusy(true);
    try {
      await createInvoice({
        studentId: studentId || (students[0]?.id ?? ""),
        feeTypeId: createFeeTypeId || (feeTypes[0]?.id ?? ""),
        amountDue: amountDue.trim(),
        ...(discount.trim() === "" ? {} : { discount: discount.trim() }),
        ...(waiverReason.trim() === ""
          ? {}
          : { waiverReason: waiverReason.trim() }),
        ...(description.trim() === ""
          ? {}
          : { description: description.trim() }),
        dueDate,
      });
      toast.success(t("fees.common.created"));
      setCreateOpen(false);
      setAmountDue("");
      setDiscount("");
      setWaiverReason("");
      setDescription("");
      await invalidate();
    } catch (error) {
      setCreateError(
        error instanceof ApiError ? error.message : t("fees.common.failed"),
      );
    } finally {
      setCreateBusy(false);
    }
  }

  async function runPreview(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    setGenError(null);
    setGenBusy(true);
    try {
      const preview = await previewInvoiceGeneration({
        feeStructureId: genStructureId || (activeStructures[0]?.id ?? ""),
        dueDate: genDueDate,
        ...(genSectionId === "all" ? {} : { sectionId: genSectionId }),
      });
      setGenPreview(preview);
    } catch (error) {
      setGenError(
        error instanceof ApiError ? error.message : t("fees.common.failed"),
      );
    } finally {
      setGenBusy(false);
    }
  }

  async function runGenerate(): Promise<void> {
    setGenError(null);
    setGenBusy(true);
    try {
      await generateInvoices(
        {
          feeStructureId: genStructureId || (structures[0]?.id ?? ""),
          dueDate: genDueDate,
          ...(genSectionId === "all" ? {} : { sectionId: genSectionId }),
        },
        crypto.randomUUID(),
      );
      toast.success(t("fees.invoices.executed"));
      setGenerateOpen(false);
      setGenPreview(null);
      await invalidate();
    } catch (error) {
      setGenError(
        error instanceof ApiError ? error.message : t("fees.common.failed"),
      );
    } finally {
      setGenBusy(false);
    }
  }

  async function submitVoid(): Promise<void> {
    if (voidTarget === null) return;
    setVoidBusy(true);
    try {
      await voidInvoice(voidTarget.id, voidReason.trim());
      toast.success(t("fees.invoices.voided"));
      setVoidTarget(null);
      setVoidReason("");
      await invalidate();
    } catch (error) {
      toast.error(
        error instanceof ApiError ? error.message : t("fees.common.failed"),
      );
    } finally {
      setVoidBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-text">
            {t("fees.invoices.title")}
          </h1>
          <p className="mt-1 text-text-muted">
            {t("fees.invoices.description")}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="secondary"
            onClick={() => setGenerateOpen(true)}
          >
            {t("fees.invoices.generate")}
          </Button>
          <Button type="button" onClick={() => setCreateOpen(true)}>
            {t("fees.invoices.createInvoice")}
          </Button>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <TextField
          id="invoice-search"
          label={t("fees.invoices.search")}
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
        />
        <Select
          id="invoice-status"
          label={t("fees.invoices.statusFilter")}
          value={status === "" ? "all" : status}
          onValueChange={(value) =>
            updateParams({
              status: value === "all" ? undefined : value,
              page: undefined,
            })
          }
          options={[
            { value: "all", label: t("fees.invoices.allStatuses") },
            ...(["open", "partially_paid", "paid", "void"] as const).map(
              (value) => ({
                value,
                label: t(`fees.invoiceStatus.${value}`),
              }),
            ),
          ]}
        />
        <Select
          id="invoice-year"
          label={t("fees.invoices.yearFilter")}
          value={academicYearId === "" ? "all" : academicYearId}
          onValueChange={(value) =>
            updateParams({
              academicYearId: value === "all" ? undefined : value,
              page: undefined,
            })
          }
          options={[
            { value: "all", label: t("fees.invoices.allYears") },
            ...(yearsQuery.data?.items ?? []).map((year) => ({
              value: year.id,
              label: year.name,
            })),
          ]}
        />
        <Select
          id="invoice-class"
          label={t("fees.invoices.classFilter")}
          value={classId === "" ? "all" : classId}
          onValueChange={(value) =>
            updateParams({
              classId: value === "all" ? undefined : value,
              page: undefined,
            })
          }
          options={[
            { value: "all", label: t("fees.invoices.allClasses") },
            ...(classesQuery.data?.items ?? []).map((klass) => ({
              value: klass.id,
              label: klass.name,
            })),
          ]}
        />
        <Select
          id="invoice-fee-type"
          label={t("fees.invoices.feeTypeFilter")}
          value={feeTypeId === "" ? "all" : feeTypeId}
          onValueChange={(value) =>
            updateParams({
              feeTypeId: value === "all" ? undefined : value,
              page: undefined,
            })
          }
          options={[
            { value: "all", label: t("fees.invoices.allFeeTypes") },
            ...feeTypes.map((item) => ({ value: item.id, label: item.name })),
          ]}
        />
        <TextField
          id="invoice-due-from"
          label={t("fees.invoices.dueFrom")}
          type="date"
          value={dueFrom}
          onChange={(e) =>
            updateParams({
              dueFrom: e.target.value || undefined,
              page: undefined,
            })
          }
        />
        <TextField
          id="invoice-due-to"
          label={t("fees.invoices.dueTo")}
          type="date"
          value={dueTo}
          onChange={(e) =>
            updateParams({
              dueTo: e.target.value || undefined,
              page: undefined,
            })
          }
        />
        {hasFilters ? (
          <div className="flex items-end">
            <Button
              type="button"
              variant="ghost"
              onClick={() => router.replace("/app/fees/invoices")}
            >
              {t("fees.common.clearFilters")}
            </Button>
          </div>
        ) : null}
      </div>

      {invoicesQuery.isLoading ? (
        <div className="flex flex-col gap-2" aria-busy="true">
          <Skeleton variant="row" />
          <Skeleton variant="row" />
        </div>
      ) : invoicesQuery.isError ? (
        <ErrorState
          title={t("fees.invoices.title")}
          description={t("fees.common.failed")}
          requestId={
            invoicesQuery.error instanceof ApiError
              ? invoicesQuery.error.requestId
              : undefined
          }
          retryLabel={t("common.retry")}
          onRetry={() => void invoicesQuery.refetch()}
        />
      ) : items.length === 0 ? (
        <EmptyState
          title={
            hasFilters ? t("fees.common.noResults") : t("fees.invoices.empty")
          }
        />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border bg-surface">
          <table className="w-full text-sm">
            <caption className="sr-only">{t("fees.invoices.title")}</caption>
            <thead className="bg-surface-2 text-left">
              <tr>
                <th scope="col" className="px-3 py-2">
                  {t("fees.invoices.invoiceNo")}
                </th>
                <th scope="col" className="px-3 py-2">
                  {t("fees.invoices.student")}
                </th>
                <th scope="col" className="px-3 py-2">
                  {t("fees.invoices.classColumn")}
                </th>
                <th scope="col" className="px-3 py-2">
                  {t("fees.invoices.feeType")}
                </th>
                <th scope="col" className="px-3 py-2">
                  {t("fees.invoices.dueDate")}
                </th>
                <th scope="col" className="px-3 py-2 text-right">
                  {t("fees.invoices.amountDue")}
                </th>
                <th scope="col" className="px-3 py-2 text-right">
                  {t("fees.invoices.discount")}
                </th>
                <th scope="col" className="px-3 py-2 text-right">
                  {t("fees.invoices.paid")}
                </th>
                <th scope="col" className="px-3 py-2 text-right">
                  {t("fees.invoices.outstanding")}
                </th>
                <th scope="col" className="px-3 py-2">
                  {t("fees.invoices.status")}
                </th>
                <th scope="col" className="px-3 py-2">
                  {t("fees.common.actions")}
                </th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id} className="border-t border-border">
                  <td className="px-3 py-2">
                    <Link
                      href={`/app/fees/invoices/${item.id}`}
                      className="font-medium text-primary hover:underline"
                    >
                      {item.invoiceNo}
                    </Link>
                  </td>
                  <td className="px-3 py-2">
                    {item.studentName}
                    <span className="block text-xs text-text-muted">
                      {item.studentCode}
                    </span>
                  </td>
                  <td className="px-3 py-2">
                    {item.className}
                    {item.sectionName === null ? "" : ` · ${item.sectionName}`}
                  </td>
                  <td className="px-3 py-2">{item.feeTypeName}</td>
                  <td className="px-3 py-2">{item.dueDate}</td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {item.amountDue}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {item.discount}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {item.paid}
                  </td>
                  <td className="px-3 py-2 text-right font-medium tabular-nums">
                    {item.outstanding}
                  </td>
                  <td className="px-3 py-2">
                    <StatusBadge variant={invoiceVariant(item.status)}>
                      {t(`fees.invoiceStatus.${item.status}`)}
                    </StatusBadge>
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex flex-wrap gap-2">
                      <Link
                        href={`/app/fees/invoices/${item.id}`}
                        className="text-sm text-primary hover:underline"
                      >
                        {t("fees.invoices.view")}
                      </Link>
                      {item.status !== "void" ? (
                        <button
                          type="button"
                          className="text-sm text-danger hover:underline"
                          onClick={() => {
                            setVoidTarget(item);
                            setVoidReason("");
                          }}
                        >
                          {t("fees.invoices.void")}
                        </button>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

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

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent
          title={t("fees.invoices.newTitle")}
          closeLabel={t("common.close")}
        >
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => void submitCreate(e)}
          >
            {createError ? <Alert variant="danger">{createError}</Alert> : null}
            <Select
              id="invoice-student"
              label={t("fees.invoices.selectStudent")}
              value={studentId || (students[0]?.id ?? "")}
              onValueChange={setStudentId}
              options={students.map((student) => ({
                value: student.id,
                label: `${student.fullName} (${student.studentCode})`,
              }))}
            />
            <Select
              id="invoice-fee-type-create"
              label={t("fees.invoices.selectFeeType")}
              value={createFeeTypeId || (feeTypes[0]?.id ?? "")}
              onValueChange={setCreateFeeTypeId}
              options={feeTypes.map((item) => ({
                value: item.id,
                label: item.name,
              }))}
            />
            <TextField
              id="invoice-amount"
              label={t("fees.invoices.amountDue")}
              inputMode="decimal"
              value={amountDue}
              required
              onChange={(e) => setAmountDue(e.target.value)}
            />
            <TextField
              id="invoice-discount"
              label={t("fees.invoices.discount")}
              inputMode="decimal"
              value={discount}
              onChange={(e) => setDiscount(e.target.value)}
            />
            <TextField
              id="invoice-waiver"
              label={t("fees.invoices.waiverReason")}
              value={waiverReason}
              onChange={(e) => setWaiverReason(e.target.value)}
            />
            <TextField
              id="invoice-description"
              label={t("fees.invoices.descriptionLabel")}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
            <TextField
              id="invoice-due-date"
              label={t("fees.invoices.dueDate")}
              type="date"
              value={dueDate}
              required
              onChange={(e) => setDueDate(e.target.value)}
            />
            <div className="flex justify-end gap-3">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setCreateOpen(false)}
              >
                {t("common.cancel")}
              </Button>
              <Button type="submit" loading={createBusy}>
                {t("fees.invoices.save")}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={generateOpen}
        onOpenChange={(open) => {
          setGenerateOpen(open);
          if (!open) setGenPreview(null);
        }}
      >
        <DialogContent
          title={t("fees.invoices.generateTitle")}
          closeLabel={t("common.close")}
        >
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => void runPreview(e)}
          >
            {genError ? <Alert variant="danger">{genError}</Alert> : null}
            <Select
              id="generate-structure"
              label={t("fees.invoices.structure")}
              value={genStructureId || (activeStructures[0]?.id ?? "")}
              onValueChange={(value) => {
                setGenStructureId(value);
                setGenPreview(null);
              }}
              options={activeStructures.map((item) => ({
                value: item.id,
                label: `${item.feeTypeName} · ${item.className ?? t("fees.setup.allClasses")} · ${item.amount}`,
              }))}
            />
            <Select
              id="generate-section"
              label={t("fees.invoices.section")}
              value={genSectionId}
              onValueChange={(value) => {
                setGenSectionId(value);
                setGenPreview(null);
              }}
              options={[
                { value: "all", label: t("fees.invoices.allSections") },
                ...sections.map((section) => ({
                  value: section.id,
                  label: section.name,
                })),
              ]}
            />
            <TextField
              id="generate-due-date"
              label={t("fees.invoices.dueDate")}
              type="date"
              value={genDueDate}
              required
              onChange={(e) => {
                setGenDueDate(e.target.value);
                setGenPreview(null);
              }}
            />
            <div className="flex justify-end gap-3">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setGenerateOpen(false)}
              >
                {t("common.cancel")}
              </Button>
              <Button type="submit" variant="secondary" loading={genBusy}>
                {t("fees.invoices.preview")}
              </Button>
            </div>
          </form>
          {genPreview ? (
            <div className="mt-4 flex flex-col gap-3">
              <p className="text-sm text-text-muted">
                {t("fees.invoices.eligible")}: {genPreview.eligibleCount} ·{" "}
                {t("fees.invoices.alreadyInvoiced")}:{" "}
                {genPreview.alreadyInvoicedCount}
              </p>
              {genPreview.students.length === 0 ? (
                <p className="text-sm text-text-muted">
                  {t("fees.invoices.noEligible")}
                </p>
              ) : (
                <div className="max-h-48 overflow-y-auto rounded-md border border-border">
                  <table className="w-full text-sm">
                    <tbody>
                      {genPreview.students.map((student) => (
                        <tr
                          key={student.studentId}
                          className="border-b border-border last:border-b-0"
                        >
                          <td className="px-3 py-1.5">{student.fullName}</td>
                          <td className="px-3 py-1.5 text-right">
                            <StatusBadge
                              variant={
                                student.status === "eligible"
                                  ? "success"
                                  : "neutral"
                              }
                            >
                              {student.status === "eligible"
                                ? t("fees.invoices.eligible")
                                : t("fees.invoices.alreadyInvoiced")}
                            </StatusBadge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <div className="flex justify-end">
                <Button
                  type="button"
                  loading={genBusy}
                  disabled={genPreview.eligibleCount === 0}
                  onClick={() => void runGenerate()}
                >
                  {t("fees.invoices.execute")}
                </Button>
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>

      <Dialog
        open={voidTarget !== null}
        onOpenChange={(open) => {
          if (!open) setVoidTarget(null);
        }}
      >
        <DialogContent
          title={t("fees.invoices.voidTitle")}
          closeLabel={t("common.close")}
        >
          <div className="flex flex-col gap-4">
            <TextField
              id="void-invoice-reason"
              label={t("fees.invoices.voidReason")}
              value={voidReason}
              onChange={(e) => setVoidReason(e.target.value)}
            />
            <div className="flex justify-end gap-3">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setVoidTarget(null)}
              >
                {t("common.cancel")}
              </Button>
              <Button
                type="button"
                variant="danger"
                loading={voidBusy}
                disabled={voidReason.trim().length < 3}
                onClick={() => void submitVoid()}
              >
                {t("fees.invoices.voidConfirm")}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function InvoicesPage() {
  return <InvoicesView />;
}
