"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type {
  PromotionExecuteResult,
  PromotionPreview,
  PromotionRequestInput,
} from "@sms/contracts/promotions";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Select } from "@/components/ui/select";
import { StatusBadge } from "@/components/ui/status-badge";
import {
  useAcademicYears,
  useClasses,
  useSections,
} from "@/features/academics/api";
import { executePromotion, previewPromotion } from "@/features/promotions/api";
import { ApiError } from "@/lib/api/client";

function newIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return `promo-${crypto.randomUUID()}`;
  }
  return `promo-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function outcomeVariant(
  outcome: string,
): "success" | "info" | "neutral" | "danger" {
  if (outcome === "promoted") return "success";
  if (outcome === "repeated") return "info";
  if (outcome === "error") return "danger";
  return "neutral";
}

export default function PromotionsPage() {
  const t = useTranslations();
  const yearsQuery = useAcademicYears({ pageSize: 100 });
  const classesQuery = useClasses({ pageSize: 100 });
  const sectionsQuery = useSections({ pageSize: 100 });

  const [fromAcademicYearId, setFromAcademicYearId] = React.useState("");
  const [fromClassId, setFromClassId] = React.useState("");
  const [fromSectionId, setFromSectionId] = React.useState("");
  const [toAcademicYearId, setToAcademicYearId] = React.useState("");
  const [toClassId, setToClassId] = React.useState("");
  const [toSectionId, setToSectionId] = React.useState("");
  const [repeats, setRepeats] = React.useState<Record<string, boolean>>({});
  const [preview, setPreview] = React.useState<PromotionPreview | null>(null);
  const [result, setResult] = React.useState<PromotionExecuteResult | null>(
    null,
  );
  const [idempotencyKey, setIdempotencyKey] = React.useState<string | null>(
    null,
  );
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [banner, setBanner] = React.useState<string | null>(null);

  const yearOptions = (yearsQuery.data?.items ?? []).map((year) => ({
    value: year.id,
    label: year.name,
  }));
  const classOptions = (classesQuery.data?.items ?? []).map((klass) => ({
    value: klass.id,
    label: klass.name,
  }));
  const filterSections = (classId: string) =>
    (sectionsQuery.data?.items ?? [])
      .filter((section) => section.classId === classId)
      .map((section) => ({ value: section.id, label: section.name }));

  function payload(): PromotionRequestInput {
    return {
      fromAcademicYearId,
      fromClassId,
      ...(fromSectionId === "" ? {} : { fromSectionId }),
      toAcademicYearId,
      toClassId,
      ...(toSectionId === "" ? {} : { toSectionId }),
      decisions: Object.entries(repeats).map(([studentId, repeat]) => ({
        studentId,
        repeat,
      })),
    };
  }

  async function runPreview(): Promise<void> {
    setBusy(true);
    setBanner(null);
    setErrors({});
    setResult(null);
    try {
      const data = await previewPromotion(payload());
      setPreview(data);
      setIdempotencyKey(newIdempotencyKey());
    } catch (error) {
      setPreview(null);
      if (error instanceof ApiError) {
        if (error.status === 422 && error.fieldErrors) {
          setErrors(error.fieldErrors);
        } else {
          setBanner(error.message || t("api.unexpected"));
        }
      } else {
        setBanner(t("api.unexpected"));
      }
    } finally {
      setBusy(false);
    }
  }

  async function runExecute(): Promise<void> {
    if (idempotencyKey === null) return;
    setBusy(true);
    setBanner(null);
    try {
      const data = await executePromotion(payload(), idempotencyKey);
      setResult(data);
      setConfirmOpen(false);
      toast.success(t("promotions.executed"));
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        setBanner(error.message || t("api.conflict"));
      } else {
        setBanner(t("api.unexpected"));
      }
      setConfirmOpen(false);
    } finally {
      setBusy(false);
    }
  }

  const ready =
    fromAcademicYearId !== "" &&
    fromClassId !== "" &&
    toAcademicYearId !== "" &&
    toClassId !== "";

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-bold text-text">
          {t("promotions.title")}
        </h1>
        <p className="mt-1 text-text-muted">{t("promotions.description")}</p>
      </div>

      {banner ? <Alert variant="danger">{banner}</Alert> : null}

      <section className="flex flex-col gap-4 rounded-lg border border-border p-4">
        <h2 className="text-lg font-semibold text-text">
          {t("promotions.step1")}
        </h2>
        <div className="grid gap-4 sm:grid-cols-3">
          <Select
            id="promo-from-year"
            label={t("promotions.fromYear")}
            value={fromAcademicYearId}
            onValueChange={(value) => {
              setFromAcademicYearId(value);
              setPreview(null);
            }}
            options={yearOptions}
            placeholder={t("students.form.choose")}
            emptyText={t("students.form.noOptions")}
            error={errors.fromAcademicYearId}
          />
          <Select
            id="promo-from-class"
            label={t("promotions.fromClass")}
            value={fromClassId}
            onValueChange={(value) => {
              setFromClassId(value);
              setFromSectionId("");
              setPreview(null);
            }}
            options={classOptions}
            placeholder={t("students.form.choose")}
            emptyText={t("students.form.noOptions")}
            error={errors.fromClassId}
          />
          <Select
            id="promo-from-section"
            label={t("promotions.fromSection")}
            value={fromSectionId}
            onValueChange={(value) => {
              setFromSectionId(value);
              setPreview(null);
            }}
            options={filterSections(fromClassId)}
            placeholder={t("students.form.choose")}
            emptyText={t("students.form.noOptions")}
            error={errors.fromSectionId}
          />
          <Select
            id="promo-to-year"
            label={t("promotions.toYear")}
            value={toAcademicYearId}
            onValueChange={(value) => {
              setToAcademicYearId(value);
              setPreview(null);
            }}
            options={yearOptions}
            placeholder={t("students.form.choose")}
            emptyText={t("students.form.noOptions")}
            error={errors.toAcademicYearId}
          />
          <Select
            id="promo-to-class"
            label={t("promotions.toClass")}
            value={toClassId}
            onValueChange={(value) => {
              setToClassId(value);
              setToSectionId("");
              setPreview(null);
            }}
            options={classOptions}
            placeholder={t("students.form.choose")}
            emptyText={t("students.form.noOptions")}
            error={errors.toClassId}
          />
          <Select
            id="promo-to-section"
            label={t("promotions.toSection")}
            value={toSectionId}
            onValueChange={(value) => {
              setToSectionId(value);
              setPreview(null);
            }}
            options={filterSections(toClassId)}
            placeholder={t("students.form.choose")}
            emptyText={t("students.form.noOptions")}
            error={errors.toSectionId}
          />
        </div>
        <div className="flex justify-end">
          <Button
            loading={busy}
            disabled={!ready}
            onClick={() => void runPreview()}
          >
            {t("promotions.preview")}
          </Button>
        </div>
      </section>

      {preview !== null && result === null ? (
        <section className="flex flex-col gap-4 rounded-lg border border-border p-4">
          <h2 className="text-lg font-semibold text-text">
            {t("promotions.step2")}
          </h2>
          {preview.items.length === 0 ? (
            <EmptyState
              title={t("promotions.emptyTitle")}
              description={t("promotions.emptyDescription")}
            />
          ) : (
            <>
              <p className="text-sm text-text-muted">
                {t("promotions.counts", {
                  promoted: preview.counts.promoted,
                  repeated: preview.counts.repeated,
                  skipped: preview.counts.skipped,
                })}
              </p>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <caption className="sr-only">
                    {t("promotions.preview")}
                  </caption>
                  <thead className="bg-surface-2 text-text-muted">
                    <tr>
                      <th scope="col" className="px-4 py-2 font-medium">
                        {t("students.columns.studentCode")}
                      </th>
                      <th scope="col" className="px-4 py-2 font-medium">
                        {t("students.columns.name")}
                      </th>
                      <th scope="col" className="px-4 py-2 font-medium">
                        {t("promotions.columns.outcome")}
                      </th>
                      <th scope="col" className="px-4 py-2 font-medium">
                        {t("students.form.rollNo")}
                      </th>
                      <th scope="col" className="px-4 py-2 font-medium">
                        {t("promotions.columns.repeat")}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.items.map((item) => (
                      <tr
                        key={item.studentId}
                        className="border-t border-border"
                      >
                        <td className="px-4 py-2 font-mono text-text-muted">
                          {item.studentCode}
                        </td>
                        <th
                          scope="row"
                          className="px-4 py-2 font-medium text-text"
                        >
                          {item.fullName}
                        </th>
                        <td className="px-4 py-2">
                          <StatusBadge variant={outcomeVariant(item.outcome)}>
                            {t(`promotions.outcome.${item.outcome}`)}
                          </StatusBadge>
                          {item.message === null ? null : (
                            <span className="ml-2 text-xs text-text-muted">
                              {item.message}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2 text-text-muted">
                          {item.toRollNo ?? "—"}
                        </td>
                        <td className="px-4 py-2">
                          <Checkbox
                            id={`repeat-${item.studentId}`}
                            label={t("promotions.columns.repeat")}
                            checked={repeats[item.studentId] === true}
                            onCheckedChange={(checked) =>
                              setRepeats((prev) => ({
                                ...prev,
                                [item.studentId]: checked === true,
                              }))
                            }
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="flex flex-wrap justify-end gap-3">
                <Button
                  variant="secondary"
                  loading={busy}
                  onClick={() => void runPreview()}
                >
                  {t("promotions.refreshPreview")}
                </Button>
                <Button onClick={() => setConfirmOpen(true)}>
                  {t("promotions.execute")}
                </Button>
              </div>
            </>
          )}
        </section>
      ) : null}

      {result !== null ? (
        <section className="flex flex-col gap-4 rounded-lg border border-border p-4">
          <h2 className="text-lg font-semibold text-text">
            {t("promotions.step4")}
          </h2>
          <p className="text-sm text-text-muted">
            {t("promotions.counts", {
              promoted: result.counts.promoted,
              repeated: result.counts.repeated,
              skipped: result.counts.skipped,
            })}
          </p>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">{t("promotions.step4")}</caption>
              <thead className="bg-surface-2 text-text-muted">
                <tr>
                  <th scope="col" className="px-4 py-2 font-medium">
                    {t("students.columns.studentCode")}
                  </th>
                  <th scope="col" className="px-4 py-2 font-medium">
                    {t("students.columns.name")}
                  </th>
                  <th scope="col" className="px-4 py-2 font-medium">
                    {t("promotions.columns.outcome")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {result.items.map((item) => (
                  <tr key={item.studentId} className="border-t border-border">
                    <td className="px-4 py-2 font-mono text-text-muted">
                      {item.studentCode}
                    </td>
                    <th scope="row" className="px-4 py-2 font-medium text-text">
                      {item.fullName}
                    </th>
                    <td className="px-4 py-2">
                      <StatusBadge variant={outcomeVariant(item.outcome)}>
                        {t(`promotions.outcome.${item.outcome}`)}
                      </StatusBadge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent
          title={t("promotions.confirmTitle")}
          closeLabel={t("common.close")}
        >
          <p className="text-sm text-text-muted">
            {t("promotions.confirmDescription", {
              promoted: preview?.counts.promoted ?? 0,
              repeated: preview?.counts.repeated ?? 0,
              skipped: preview?.counts.skipped ?? 0,
            })}
          </p>
          <div className="flex justify-end gap-3">
            <DialogClose asChild>
              <Button variant="secondary">{t("common.cancel")}</Button>
            </DialogClose>
            <Button loading={busy} onClick={() => void runExecute()}>
              {t("promotions.execute")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
