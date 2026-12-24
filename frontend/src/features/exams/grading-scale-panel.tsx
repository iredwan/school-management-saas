"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { GradingScale } from "@sms/contracts/exams";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { ErrorState } from "@/components/ui/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { TextField } from "@/components/ui/text-field";
import {
  createGradingScale,
  updateGradingScale,
  useExamsInvalidation,
  useGradingScales,
} from "@/features/exams/api";
import { ApiError } from "@/lib/api/client";

interface BandInput {
  minPercent: string;
  maxPercent: string;
  gradeLabel: string;
  gradePoint: string;
  isPass: boolean;
}

const EMPTY_BAND: BandInput = {
  minPercent: "",
  maxPercent: "",
  gradeLabel: "",
  gradePoint: "",
  isPass: true,
};

/** Grading scale management tab (P11-02 API, AppFlow §5.11 settings). */
export function GradingScalePanel() {
  const t = useTranslations();
  const invalidate = useExamsInvalidation();
  const query = useGradingScales();
  const [open, setOpen] = React.useState(false);
  const [name, setName] = React.useState("");
  const [bands, setBands] = React.useState<BandInput[]>([{ ...EMPTY_BAND }]);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string>>(
    {},
  );
  const [defaultingId, setDefaultingId] = React.useState<string | null>(null);

  if (query.isLoading) {
    return <Skeleton variant="card" />;
  }
  if (query.isError || query.data === undefined) {
    return (
      <ErrorState
        title={t("exams.gradingScale.title")}
        description={t("exams.gradingScale.error")}
        requestId={
          query.error instanceof ApiError ? query.error.requestId : undefined
        }
        retryLabel={t("common.retry")}
        onRetry={() => void query.refetch()}
      />
    );
  }
  const scales = query.data.items;

  function openCreate(): void {
    setName("");
    setBands([{ ...EMPTY_BAND }]);
    setError(null);
    setFieldErrors({});
    setOpen(true);
  }

  function updateBand(index: number, patch: Partial<BandInput>): void {
    setBands((rows) =>
      rows.map((row, position) =>
        position === index ? { ...row, ...patch } : row,
      ),
    );
  }

  async function submit(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setFieldErrors({});
    try {
      await createGradingScale({ name: name.trim(), bands });
      toast.success(t("exams.gradingScale.created"));
      setOpen(false);
      invalidate();
      await query.refetch();
    } catch (caught) {
      if (
        caught instanceof ApiError &&
        caught.status === 422 &&
        caught.fieldErrors
      ) {
        setFieldErrors(caught.fieldErrors);
        const bandsError = Object.entries(caught.fieldErrors).find(
          ([key]) => key.startsWith("bands") || key === "name",
        );
        if (bandsError !== undefined) setError(bandsError[1]);
      } else {
        setError(
          caught instanceof ApiError
            ? caught.message
            : t("exams.common.failed"),
        );
      }
    } finally {
      setBusy(false);
    }
  }

  async function makeDefault(scale: GradingScale): Promise<void> {
    setDefaultingId(scale.id);
    try {
      await updateGradingScale(scale.id, {
        version: scale.version,
        isDefault: true,
      });
      toast.success(t("exams.gradingScale.defaultSaved"));
      invalidate();
      await query.refetch();
    } catch (caught) {
      toast.error(
        caught instanceof ApiError ? caught.message : t("exams.common.failed"),
      );
    } finally {
      setDefaultingId(null);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-text-muted">
          {t("exams.gradingScale.description")}
        </p>
        <Button type="button" onClick={openCreate}>
          {t("exams.gradingScale.new")}
        </Button>
      </div>

      {scales.map((scale) => (
        <div
          key={scale.id}
          className="rounded-lg border border-border bg-surface p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-base font-semibold text-text">
              {scale.name}{" "}
              {scale.isDefault ? (
                <StatusBadge variant="success">
                  {t("exams.gradingScale.default")}
                </StatusBadge>
              ) : null}
            </h3>
            {!scale.isDefault ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                loading={defaultingId === scale.id}
                onClick={() => void makeDefault(scale)}
              >
                {t("exams.gradingScale.makeDefault")}
              </Button>
            ) : null}
          </div>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-sm">
              <caption className="sr-only">{scale.name}</caption>
              <thead className="bg-surface-2 text-left">
                <tr>
                  <th scope="col" className="px-2 py-1">
                    {t("exams.gradingScale.minPercent")}
                  </th>
                  <th scope="col" className="px-2 py-1">
                    {t("exams.gradingScale.maxPercent")}
                  </th>
                  <th scope="col" className="px-2 py-1">
                    {t("exams.gradingScale.gradeLabel")}
                  </th>
                  <th scope="col" className="px-2 py-1">
                    {t("exams.gradingScale.gradePoint")}
                  </th>
                  <th scope="col" className="px-2 py-1">
                    {t("exams.gradingScale.pass")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {scale.bands.map((band) => (
                  <tr key={band.id} className="border-t border-border">
                    <td className="px-2 py-1 tabular-nums">
                      {band.minPercent}
                    </td>
                    <td className="px-2 py-1 tabular-nums">
                      {band.maxPercent}
                    </td>
                    <td className="px-2 py-1">{band.gradeLabel}</td>
                    <td className="px-2 py-1 tabular-nums">
                      {band.gradePoint}
                    </td>
                    <td className="px-2 py-1">
                      {band.isPass
                        ? t("exams.gradingScale.pass")
                        : t("exams.gradingScale.fail")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ))}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          title={t("exams.gradingScale.new")}
          description={t("exams.gradingScale.dialogDescription")}
          closeLabel={t("common.close")}
        >
          <form
            className="flex flex-col gap-4"
            onSubmit={(event) => void submit(event)}
          >
            {error ? <Alert variant="danger">{error}</Alert> : null}
            <TextField
              id="grading-scale-name"
              label={t("exams.gradingScale.name")}
              value={name}
              maxLength={100}
              required
              onChange={(event) => setName(event.target.value)}
              error={fieldErrors.name}
            />
            {bands.map((band, index) => (
              <div
                key={index}
                className="grid grid-cols-2 gap-2 rounded-md border border-border p-2 md:grid-cols-5"
              >
                <TextField
                  id={`band-min-${index}`}
                  label={t("exams.gradingScale.minPercent")}
                  inputMode="decimal"
                  value={band.minPercent}
                  onChange={(event) =>
                    updateBand(index, { minPercent: event.target.value })
                  }
                />
                <TextField
                  id={`band-max-${index}`}
                  label={t("exams.gradingScale.maxPercent")}
                  inputMode="decimal"
                  value={band.maxPercent}
                  onChange={(event) =>
                    updateBand(index, { maxPercent: event.target.value })
                  }
                />
                <TextField
                  id={`band-label-${index}`}
                  label={t("exams.gradingScale.gradeLabel")}
                  value={band.gradeLabel}
                  onChange={(event) =>
                    updateBand(index, { gradeLabel: event.target.value })
                  }
                />
                <TextField
                  id={`band-point-${index}`}
                  label={t("exams.gradingScale.gradePoint")}
                  inputMode="decimal"
                  value={band.gradePoint}
                  onChange={(event) =>
                    updateBand(index, { gradePoint: event.target.value })
                  }
                />
                <div className="flex items-end gap-2">
                  <Checkbox
                    id={`band-pass-${index}`}
                    label={t("exams.gradingScale.pass")}
                    checked={band.isPass}
                    onCheckedChange={(checked) =>
                      updateBand(index, { isPass: checked === true })
                    }
                  />
                  {bands.length > 1 ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        setBands((rows) =>
                          rows.filter((_, position) => position !== index),
                        )
                      }
                    >
                      {t("exams.create.remove")}
                    </Button>
                  ) : null}
                </div>
              </div>
            ))}
            <div>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setBands((rows) => [...rows, { ...EMPTY_BAND }])}
              >
                {t("exams.gradingScale.addBand")}
              </Button>
            </div>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setOpen(false)}
              >
                {t("common.cancel")}
              </Button>
              <Button type="submit" loading={busy}>
                {t("common.save")}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
