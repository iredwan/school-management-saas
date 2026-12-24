"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";
import type { NoticeAudienceType } from "@sms/contracts/notices";
import { Alert } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { TextField } from "@/components/ui/text-field";
import { useClasses } from "@/features/academics/api";
import { createNotice, publishNotice } from "@/features/notices/api";
import { ApiError } from "@/lib/api/client";

const ROLES = ["school_admin", "teacher", "accountant"] as const;

export default function NewNoticePage() {
  const t = useTranslations();
  const router = useRouter();
  const queryClient = useQueryClient();
  const classesQuery = useClasses({
    page: 1,
    pageSize: 100,
    sortBy: "sortOrder",
    sortOrder: "asc",
  });

  const [title, setTitle] = React.useState("");
  const [body, setBody] = React.useState("");
  const [audienceType, setAudienceType] =
    React.useState<NoticeAudienceType>("all");
  const [roles, setRoles] = React.useState<string[]>([]);
  const [classIds, setClassIds] = React.useState<string[]>([]);
  const [publishAtLocal, setPublishAtLocal] = React.useState("");
  const [busy, setBusy] = React.useState<
    "draft" | "publish" | "schedule" | null
  >(null);
  const [error, setError] = React.useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string>>(
    {},
  );

  function toggle(list: string[], value: string): string[] {
    return list.includes(value)
      ? list.filter((item) => item !== value)
      : [...list, value];
  }

  function validate(mode: "draft" | "publish" | "schedule"): boolean {
    const errors: Record<string, string> = {};
    if (title.trim() === "") errors.title = t("validation.required");
    if (body.trim() === "") errors.body = t("validation.required");
    if (audienceType === "roles" && roles.length === 0) {
      errors.audienceRoles = t("validation.required");
    }
    if (audienceType === "classes" && classIds.length === 0) {
      errors.audienceClassIds = t("validation.required");
    }
    if (mode === "schedule" && publishAtLocal === "") {
      errors.publishAt = t("validation.required");
    }
    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  }

  async function submit(mode: "draft" | "publish" | "schedule"): Promise<void> {
    setBusy(mode);
    setError(null);
    if (!validate(mode)) {
      setBusy(null);
      return;
    }
    try {
      const notice = await createNotice({
        title: title.trim(),
        body: body.trim(),
        audienceType,
        ...(audienceType === "roles"
          ? { audienceRoles: roles as Array<(typeof ROLES)[number]> }
          : {}),
        ...(audienceType === "classes" ? { audienceClassIds: classIds } : {}),
      });
      if (mode === "draft") {
        toast.success(t("notices.saveDraftToast"));
      } else if (mode === "publish") {
        await publishNotice(notice.id, {});
        toast.success(t("notices.publishedToast"));
      } else {
        const when = new Date(publishAtLocal);
        if (Number.isNaN(when.getTime())) {
          setFieldErrors({ publishAt: t("validation.required") });
          setBusy(null);
          return;
        }
        await publishNotice(notice.id, { publishAt: when.toISOString() });
        toast.success(t("notices.scheduledToast"));
      }
      await queryClient.invalidateQueries({ queryKey: ["notices"] });
      router.push("/app/notices");
    } catch (caught) {
      if (caught instanceof ApiError) {
        if (caught.fieldErrors !== undefined) {
          setFieldErrors(caught.fieldErrors);
        }
        setError(caught.message);
      } else {
        setError(t("notices.errorFallback"));
      }
    } finally {
      setBusy(null);
    }
  }

  const classes = classesQuery.data?.items ?? [];

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-bold text-text">
          {t("notices.composerTitle")}
        </h1>
        <p className="mt-1 text-text-muted">{t("notices.composerSubtitle")}</p>
      </div>

      {error !== null ? <Alert variant="danger">{error}</Alert> : null}

      <form
        className="flex max-w-2xl flex-col gap-4 rounded-lg border border-border bg-surface p-4 md:p-6"
        onSubmit={(event) => {
          event.preventDefault();
          void submit("publish");
        }}
      >
        <TextField
          id="notice-title"
          label={t("notices.titleLabel")}
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          error={fieldErrors.title}
          required
        />

        <div className="flex flex-col gap-1">
          <label
            htmlFor="notice-body"
            className="text-sm font-medium text-text"
          >
            {t("notices.bodyLabel")}
          </label>
          <textarea
            id="notice-body"
            value={body}
            onChange={(event) => setBody(event.target.value)}
            required
            rows={8}
            aria-invalid={fieldErrors.body !== undefined ? true : undefined}
            aria-describedby={
              fieldErrors.body !== undefined ? "notice-body-error" : undefined
            }
            className="w-full rounded-md border border-border-strong bg-bg px-3 py-2 text-base text-text placeholder:text-text-subtle focus-visible:border-primary aria-[invalid=true]:border-danger"
          />
          {fieldErrors.body !== undefined ? (
            <p id="notice-body-error" className="text-sm text-danger">
              {fieldErrors.body}
            </p>
          ) : null}
        </div>

        <fieldset className="flex flex-col gap-2">
          <legend className="text-sm font-medium text-text">
            {t("notices.audienceLabel")}
          </legend>
          <div className="flex flex-wrap gap-4">
            {(
              [
                ["all", t("notices.audienceAll")],
                ["roles", t("notices.audienceRoles")],
                ["classes", t("notices.audienceClasses")],
              ] as const
            ).map(([value, label]) => (
              <label
                key={value}
                className="flex items-center gap-2 text-sm text-text"
              >
                <input
                  type="radio"
                  name="audienceType"
                  value={value}
                  checked={audienceType === value}
                  onChange={() => setAudienceType(value)}
                  className="size-4 accent-[var(--primary)]"
                />
                {label}
              </label>
            ))}
          </div>
        </fieldset>

        {audienceType === "roles" ? (
          <fieldset className="flex flex-col gap-2">
            <legend className="text-sm font-medium text-text">
              {t("notices.rolesLabel")}
            </legend>
            <div className="flex flex-wrap gap-4">
              {ROLES.map((role) => (
                <Checkbox
                  key={role}
                  id={`notice-role-${role}`}
                  label={t(`notices.roleNames.${role}`)}
                  checked={roles.includes(role)}
                  onCheckedChange={() =>
                    setRoles((current) => toggle(current, role))
                  }
                />
              ))}
            </div>
            {fieldErrors.audienceRoles !== undefined ? (
              <p className="text-sm text-danger">{fieldErrors.audienceRoles}</p>
            ) : null}
          </fieldset>
        ) : null}

        {audienceType === "classes" ? (
          <fieldset className="flex flex-col gap-2">
            <legend className="text-sm font-medium text-text">
              {t("notices.classesLabel")}
            </legend>
            {classes.length === 0 ? (
              <p className="text-sm text-text-muted">
                {t("notices.noClasses")}
              </p>
            ) : (
              <div className="flex flex-wrap gap-4">
                {classes.map((klass) => (
                  <Checkbox
                    key={klass.id}
                    id={`notice-class-${klass.id}`}
                    label={klass.name}
                    checked={classIds.includes(klass.id)}
                    onCheckedChange={() =>
                      setClassIds((current) => toggle(current, klass.id))
                    }
                  />
                ))}
              </div>
            )}
            {fieldErrors.audienceClassIds !== undefined ? (
              <p className="text-sm text-danger">
                {fieldErrors.audienceClassIds}
              </p>
            ) : null}
          </fieldset>
        ) : null}

        <div className="flex flex-col gap-1">
          <TextField
            id="notice-publish-at"
            type="datetime-local"
            label={t("notices.scheduleLabel")}
            hint={t("notices.scheduleHint")}
            value={publishAtLocal}
            onChange={(event) => setPublishAtLocal(event.target.value)}
            error={fieldErrors.publishAt}
          />
        </div>

        <div className="flex flex-wrap justify-end gap-3">
          <Link
            href="/app/notices"
            className={buttonVariants({ variant: "secondary" })}
          >
            {t("notices.cancel")}
          </Link>
          <Button
            variant="secondary"
            loading={busy === "draft"}
            disabled={busy !== null}
            onClick={() => void submit("draft")}
          >
            {t("notices.saveDraft")}
          </Button>
          <Button
            variant="secondary"
            loading={busy === "schedule"}
            disabled={busy !== null}
            onClick={() => void submit("schedule")}
          >
            {t("notices.schedule")}
          </Button>
          <Button
            type="submit"
            loading={busy === "publish"}
            disabled={busy !== null}
          >
            {t("notices.publishNow")}
          </Button>
        </div>
      </form>
    </div>
  );
}
