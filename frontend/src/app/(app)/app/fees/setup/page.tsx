"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { FeeStructure, FeeType } from "@sms/contracts/fees";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { TextField } from "@/components/ui/text-field";
import { useAcademicYears, useClasses } from "@/features/academics/api";
import {
  createFeeStructure,
  createFeeType,
  updateFeeStructure,
  updateFeeType,
  useFeeStructures,
  useFeeTypes,
  useFeesInvalidation,
} from "@/features/fees/api";
import { ApiError } from "@/lib/api/client";

const FREQUENCIES = ["one_time", "monthly", "term", "annual"] as const;

function SetupPage() {
  const t = useTranslations();
  const invalidate = useFeesInvalidation();
  const typesQuery = useFeeTypes({ pageSize: 100, sortBy: "name" });
  const structuresQuery = useFeeStructures({
    pageSize: 100,
    sortBy: "createdAt",
    sortOrder: "desc",
  });
  const yearsQuery = useAcademicYears({ pageSize: 100 });
  const classesQuery = useClasses({ pageSize: 100 });

  const [typeOpen, setTypeOpen] = React.useState(false);
  const [typeName, setTypeName] = React.useState("");
  const [typeCode, setTypeCode] = React.useState("");
  const [typeBusy, setTypeBusy] = React.useState(false);
  const [typeError, setTypeError] = React.useState<string | null>(null);

  const [structureOpen, setStructureOpen] = React.useState(false);
  const [yearId, setYearId] = React.useState("");
  const [classId, setClassId] = React.useState("all");
  const [feeTypeId, setFeeTypeId] = React.useState("");
  const [amount, setAmount] = React.useState("");
  const [frequency, setFrequency] = React.useState<string>("monthly");
  const [dueDay, setDueDay] = React.useState("10");
  const [structureBusy, setStructureBusy] = React.useState(false);
  const [structureError, setStructureError] = React.useState<string | null>(
    null,
  );

  const years = yearsQuery.data?.items ?? [];
  const classes = classesQuery.data?.items ?? [];
  const types = typesQuery.data?.items ?? [];
  const structures = structuresQuery.data?.items ?? [];

  async function submitType(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    setTypeError(null);
    setTypeBusy(true);
    try {
      await createFeeType({ name: typeName.trim(), code: typeCode.trim() });
      toast.success(t("fees.common.created"));
      setTypeOpen(false);
      setTypeName("");
      setTypeCode("");
      await invalidate();
    } catch (error) {
      setTypeError(
        error instanceof ApiError ? error.message : t("fees.common.failed"),
      );
    } finally {
      setTypeBusy(false);
    }
  }

  async function toggleType(item: FeeType): Promise<void> {
    try {
      await updateFeeType(item.id, { isActive: !item.isActive });
      await invalidate();
    } catch (error) {
      toast.error(
        error instanceof ApiError ? error.message : t("fees.common.failed"),
      );
    }
  }

  async function submitStructure(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    setStructureError(null);
    setStructureBusy(true);
    try {
      const parsedDay = dueDay.trim() === "" ? null : Number(dueDay);
      const effectiveYearId = yearId || (years[0]?.id ?? "");
      const effectiveFeeTypeId = feeTypeId || (types[0]?.id ?? "");
      await createFeeStructure({
        academicYearId: effectiveYearId,
        classId: classId === "all" ? null : classId,
        feeTypeId: effectiveFeeTypeId,
        amount: amount.trim(),
        frequency: frequency as (typeof FREQUENCIES)[number],
        ...(parsedDay === null ? {} : { dueDay: parsedDay }),
      });
      toast.success(t("fees.common.created"));
      setStructureOpen(false);
      setAmount("");
      await invalidate();
    } catch (error) {
      setStructureError(
        error instanceof ApiError ? error.message : t("fees.common.failed"),
      );
    } finally {
      setStructureBusy(false);
    }
  }

  async function toggleStructure(item: FeeStructure): Promise<void> {
    try {
      await updateFeeStructure(item.id, {
        isActive: !item.isActive,
        version: item.version,
      });
      await invalidate();
    } catch (error) {
      toast.error(
        error instanceof ApiError ? error.message : t("fees.common.failed"),
      );
    }
  }

  if (typesQuery.isLoading || structuresQuery.isLoading) {
    return (
      <div className="flex flex-col gap-2" aria-busy="true">
        <Skeleton variant="text" />
        <Skeleton variant="card" />
      </div>
    );
  }
  if (typesQuery.isError || structuresQuery.isError) {
    const error = typesQuery.error ?? structuresQuery.error;
    return (
      <ErrorState
        title={t("fees.setup.title")}
        description={t("fees.common.failed")}
        requestId={error instanceof ApiError ? error.requestId : undefined}
        retryLabel={t("common.retry")}
        onRetry={() => {
          void typesQuery.refetch();
          void structuresQuery.refetch();
        }}
      />
    );
  }

  return (
    <div className="flex flex-col gap-8">
      <div>
        <h1 className="text-2xl font-bold text-text">
          {t("fees.setup.title")}
        </h1>
        <p className="mt-1 text-text-muted">{t("fees.setup.description")}</p>
      </div>

      <section className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl font-semibold text-text">
            {t("fees.setup.typesTitle")}
          </h2>
          <Button type="button" onClick={() => setTypeOpen(true)}>
            {t("fees.setup.newType")}
          </Button>
        </div>
        {types.length === 0 ? (
          <EmptyState
            title={t("fees.setup.typesTitle")}
            description={t("fees.setup.typesEmpty")}
          />
        ) : (
          <div className="overflow-x-auto rounded-lg border border-border bg-surface">
            <table className="w-full text-sm">
              <thead className="bg-surface-2 text-left">
                <tr>
                  <th scope="col" className="px-3 py-2">
                    {t("fees.setup.name")}
                  </th>
                  <th scope="col" className="px-3 py-2">
                    {t("fees.setup.code")}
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
                {types.map((item) => (
                  <tr key={item.id} className="border-t border-border">
                    <td className="px-3 py-2">{item.name}</td>
                    <td className="px-3 py-2">{item.code}</td>
                    <td className="px-3 py-2">
                      <StatusBadge
                        variant={item.isActive ? "success" : "neutral"}
                      >
                        {item.isActive
                          ? t("fees.setup.active")
                          : t("fees.setup.inactive")}
                      </StatusBadge>
                    </td>
                    <td className="px-3 py-2">
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => void toggleType(item)}
                      >
                        {item.isActive
                          ? t("fees.setup.deactivate")
                          : t("fees.setup.activate")}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl font-semibold text-text">
            {t("fees.setup.structuresTitle")}
          </h2>
          <Button
            type="button"
            onClick={() => setStructureOpen(true)}
            disabled={types.length === 0 || years.length === 0}
          >
            {t("fees.setup.newStructure")}
          </Button>
        </div>
        {structures.length === 0 ? (
          <EmptyState
            title={t("fees.setup.structuresTitle")}
            description={t("fees.setup.structuresEmpty")}
          />
        ) : (
          <div className="overflow-x-auto rounded-lg border border-border bg-surface">
            <table className="w-full text-sm">
              <thead className="bg-surface-2 text-left">
                <tr>
                  <th scope="col" className="px-3 py-2">
                    {t("fees.setup.year")}
                  </th>
                  <th scope="col" className="px-3 py-2">
                    {t("fees.setup.class")}
                  </th>
                  <th scope="col" className="px-3 py-2">
                    {t("fees.setup.feeType")}
                  </th>
                  <th scope="col" className="px-3 py-2">
                    {t("fees.setup.amount")}
                  </th>
                  <th scope="col" className="px-3 py-2">
                    {t("fees.setup.frequency")}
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
                {structures.map((item) => (
                  <tr key={item.id} className="border-t border-border">
                    <td className="px-3 py-2">{item.academicYearName}</td>
                    <td className="px-3 py-2">
                      {item.className ?? t("fees.setup.allClasses")}
                    </td>
                    <td className="px-3 py-2">{item.feeTypeName}</td>
                    <td className="px-3 py-2 tabular-nums">{item.amount}</td>
                    <td className="px-3 py-2">
                      {t(`fees.frequencies.${item.frequency}`)}
                    </td>
                    <td className="px-3 py-2">
                      <StatusBadge
                        variant={item.isActive ? "success" : "neutral"}
                      >
                        {item.isActive
                          ? t("fees.setup.active")
                          : t("fees.setup.inactive")}
                      </StatusBadge>
                    </td>
                    <td className="px-3 py-2">
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => void toggleStructure(item)}
                      >
                        {item.isActive
                          ? t("fees.setup.deactivate")
                          : t("fees.setup.activate")}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <Dialog open={typeOpen} onOpenChange={setTypeOpen}>
        <DialogContent
          title={t("fees.setup.newType")}
          closeLabel={t("common.close")}
        >
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => void submitType(e)}
          >
            {typeError ? <Alert variant="danger">{typeError}</Alert> : null}
            <TextField
              id="fee-type-name"
              label={t("fees.setup.name")}
              value={typeName}
              required
              onChange={(e) => setTypeName(e.target.value)}
            />
            <TextField
              id="fee-type-code"
              label={t("fees.setup.code")}
              value={typeCode}
              required
              onChange={(e) => setTypeCode(e.target.value)}
            />
            <div className="flex justify-end gap-3">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setTypeOpen(false)}
              >
                {t("common.cancel")}
              </Button>
              <Button type="submit" loading={typeBusy}>
                {t("fees.setup.saveType")}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={structureOpen} onOpenChange={setStructureOpen}>
        <DialogContent
          title={t("fees.setup.newStructure")}
          closeLabel={t("common.close")}
        >
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => void submitStructure(e)}
          >
            {structureError ? (
              <Alert variant="danger">{structureError}</Alert>
            ) : null}
            <Select
              id="fee-structure-year"
              label={t("fees.setup.year")}
              value={yearId || (years[0]?.id ?? "")}
              onValueChange={setYearId}
              options={years.map((year) => ({
                value: year.id,
                label: year.name,
              }))}
            />
            <Select
              id="fee-structure-class"
              label={t("fees.setup.class")}
              value={classId}
              onValueChange={setClassId}
              options={[
                { value: "all", label: t("fees.setup.allClasses") },
                ...classes.map((klass) => ({
                  value: klass.id,
                  label: klass.name,
                })),
              ]}
            />
            <Select
              id="fee-structure-type"
              label={t("fees.setup.feeType")}
              value={feeTypeId || (types[0]?.id ?? "")}
              onValueChange={setFeeTypeId}
              options={types.map((item) => ({
                value: item.id,
                label: item.name,
              }))}
            />
            <TextField
              id="fee-structure-amount"
              label={t("fees.setup.amount")}
              inputMode="decimal"
              value={amount}
              required
              onChange={(e) => setAmount(e.target.value)}
            />
            <Select
              id="fee-structure-frequency"
              label={t("fees.setup.frequency")}
              value={frequency}
              onValueChange={setFrequency}
              options={FREQUENCIES.map((value) => ({
                value,
                label: t(`fees.frequencies.${value}`),
              }))}
            />
            <TextField
              id="fee-structure-due-day"
              label={t("fees.setup.dueDay")}
              inputMode="numeric"
              value={dueDay}
              onChange={(e) => setDueDay(e.target.value)}
            />
            <div className="flex justify-end gap-3">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setStructureOpen(false)}
              >
                {t("common.cancel")}
              </Button>
              <Button type="submit" loading={structureBusy}>
                {t("fees.setup.saveStructure")}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function FeesSetupPage() {
  return <SetupPage />;
}
