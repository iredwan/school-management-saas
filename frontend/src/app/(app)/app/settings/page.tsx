"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { SchoolProfile, SchoolSettings } from "@sms/contracts/schools";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ErrorState } from "@/components/ui/error-state";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { TextField } from "@/components/ui/text-field";
import { StoragePanel } from "@/features/files/storage-panel";
import { GradingScalePanel } from "@/features/exams/grading-scale-panel";
import {
  useSchool,
  useSettings,
  useUpdateSchool,
  useUpdateSettings,
} from "@/features/schools/api";
import { ApiError } from "@/lib/api/client";

type FieldErrors = Record<string, string>;

const LOCALE_VALUES = ["bn", "en"] as const;

const TIMEZONES = [
  "Asia/Dhaka",
  "Asia/Kolkata",
  "Asia/Karachi",
  "Asia/Dubai",
  "UTC",
] as const;

interface FormFeedback {
  readonly banner: string | null;
  readonly conflict: boolean;
  readonly errors: FieldErrors;
}

const NO_FEEDBACK: FormFeedback = { banner: null, conflict: false, errors: {} };

function feedbackOf(error: unknown): FormFeedback {
  if (error instanceof ApiError) {
    if (error.status === 409) return { ...NO_FEEDBACK, conflict: true };
    if (error.status === 422 && error.fieldErrors) {
      return { ...NO_FEEDBACK, errors: error.fieldErrors };
    }
    if (error.status === 403) {
      return { ...NO_FEEDBACK, banner: error.message };
    }
    return { ...NO_FEEDBACK, banner: error.message };
  }
  return { ...NO_FEEDBACK, banner: null };
}

function ConflictBanner({ onReload }: { onReload: () => void }) {
  const t = useTranslations();
  return (
    <Alert
      variant="warning"
      action={
        <Button variant="secondary" size="sm" onClick={onReload}>
          {t("pages.settings.reload")}
        </Button>
      }
    >
      {t("pages.settings.conflict")}
    </Alert>
  );
}

function ProfileForm({ school }: { school: SchoolProfile }) {
  const t = useTranslations();
  const updateSchool = useUpdateSchool();
  const [name, setName] = React.useState(school.name);
  const [busy, setBusy] = React.useState(false);
  const [feedback, setFeedback] = React.useState<FormFeedback>(NO_FEEDBACK);
  const reload = useRouter();

  async function submit(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    setFeedback(NO_FEEDBACK);
    const trimmed = name.trim();
    if (trimmed.length < 2) {
      setFeedback({
        ...NO_FEEDBACK,
        errors: { name: t("pages.settings.profile.nameError") },
      });
      return;
    }
    setBusy(true);
    try {
      await updateSchool.mutateAsync({
        name: trimmed,
        version: school.version,
      });
      toast.success(t("pages.settings.profile.saved"));
    } catch (error) {
      if (
        error instanceof ApiError &&
        error.status !== 409 &&
        error.status !== 422
      ) {
        setFeedback({ ...NO_FEEDBACK, banner: t("api.unexpected") });
      } else {
        setFeedback(feedbackOf(error));
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="flex max-w-md flex-col gap-4"
      onSubmit={(event) => void submit(event)}
    >
      {feedback.banner ? (
        <Alert variant="danger">{feedback.banner}</Alert>
      ) : null}
      {feedback.conflict ? (
        <ConflictBanner onReload={() => reload.refresh()} />
      ) : null}
      <TextField
        id="school-name"
        label={t("pages.settings.profile.name")}
        hint={t("pages.settings.profile.nameHint")}
        value={name}
        onChange={(event) => setName(event.target.value)}
        error={feedback.errors.name}
        maxLength={150}
      />
      <div>
        <Button type="submit" loading={busy}>
          {t("common.save")}
        </Button>
      </div>
    </form>
  );
}

function LocaleForm({ school }: { school: SchoolProfile }) {
  const t = useTranslations();
  const updateSchool = useUpdateSchool();
  const router = useRouter();
  const [timezone, setTimezone] = React.useState(school.timezone);
  const [currency, setCurrency] = React.useState(school.currency);
  const [locale, setLocale] = React.useState<string>(school.locale);
  const [busy, setBusy] = React.useState(false);
  const [feedback, setFeedback] = React.useState<FormFeedback>(NO_FEEDBACK);

  async function submit(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    setFeedback(NO_FEEDBACK);
    setBusy(true);
    try {
      await updateSchool.mutateAsync({
        timezone: timezone.trim(),
        currency: currency.trim().toUpperCase(),
        locale: locale === "en" ? "en" : "bn",
        version: school.version,
      });
      toast.success(t("pages.settings.locale.saved"));
    } catch (error) {
      if (
        error instanceof ApiError &&
        error.status !== 409 &&
        error.status !== 422
      ) {
        setFeedback({ ...NO_FEEDBACK, banner: t("api.unexpected") });
      } else {
        setFeedback(feedbackOf(error));
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="flex max-w-md flex-col gap-4"
      onSubmit={(event) => void submit(event)}
    >
      {feedback.banner ? (
        <Alert variant="danger">{feedback.banner}</Alert>
      ) : null}
      {feedback.conflict ? (
        <ConflictBanner onReload={() => router.refresh()} />
      ) : null}
      <TextField
        id="school-timezone"
        label={t("pages.settings.locale.timezone")}
        hint={t("pages.settings.locale.timezoneHint")}
        list="timezone-options"
        value={timezone}
        onChange={(event) => setTimezone(event.target.value)}
        error={feedback.errors.timezone}
      />
      <datalist id="timezone-options">
        {TIMEZONES.map((zone) => (
          <option key={zone} value={zone} />
        ))}
      </datalist>
      <TextField
        id="school-currency"
        label={t("pages.settings.locale.currency")}
        value={currency}
        maxLength={3}
        onChange={(event) => setCurrency(event.target.value.toUpperCase())}
        error={feedback.errors.currency}
      />
      <Select
        id="school-locale"
        label={t("pages.settings.locale.language")}
        value={locale}
        onValueChange={setLocale}
        options={LOCALE_VALUES.map((value) => ({
          value,
          label: t(`language.${value}`),
        }))}
        error={feedback.errors.locale}
      />
      <div>
        <Button type="submit" loading={busy}>
          {t("common.save")}
        </Button>
      </div>
    </form>
  );
}

function PoliciesForm({ settings }: { settings: SchoolSettings }) {
  const t = useTranslations();
  const updateSettings = useUpdateSettings();
  const router = useRouter();
  const [attendanceWindow, setAttendanceWindow] = React.useState(
    String(settings.attendanceEditWindowHours),
  );
  const [selfVerify, setSelfVerify] = React.useState(
    settings.allowPaymentSelfVerify,
  );
  const [studentCodeFormat, setStudentCodeFormat] = React.useState(
    settings.studentCodeFormat,
  );
  const [cancelledPercent, setCancelledPercent] = React.useState(
    settings.cancelledSessionsCountInPercentage,
  );
  const [busy, setBusy] = React.useState(false);
  const [feedback, setFeedback] = React.useState<FormFeedback>(NO_FEEDBACK);

  async function submit(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    setFeedback(NO_FEEDBACK);
    const hours = Number(attendanceWindow);
    if (!Number.isInteger(hours) || hours < 0 || hours > 720) {
      setFeedback({
        ...NO_FEEDBACK,
        errors: {
          attendanceEditWindowHours: t("pages.settings.policies.rangeError"),
        },
      });
      return;
    }
    setBusy(true);
    try {
      await updateSettings.mutateAsync({
        attendanceEditWindowHours: hours,
        allowPaymentSelfVerify: selfVerify,
        studentCodeFormat: studentCodeFormat.trim(),
        cancelledSessionsCountInPercentage: cancelledPercent,
        version: settings.version,
      });
      toast.success(t("pages.settings.policies.saved"));
    } catch (error) {
      if (
        error instanceof ApiError &&
        error.status !== 409 &&
        error.status !== 422
      ) {
        setFeedback({ ...NO_FEEDBACK, banner: t("api.unexpected") });
      } else {
        setFeedback(feedbackOf(error));
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="flex max-w-md flex-col gap-4"
      onSubmit={(event) => void submit(event)}
    >
      {feedback.banner ? (
        <Alert variant="danger">{feedback.banner}</Alert>
      ) : null}
      {feedback.conflict ? (
        <ConflictBanner onReload={() => router.refresh()} />
      ) : null}
      <TextField
        id="attendance-window"
        label={t("pages.settings.policies.attendanceWindow")}
        hint={t("pages.settings.policies.attendanceWindowHint")}
        type="number"
        inputMode="numeric"
        min={0}
        max={720}
        value={attendanceWindow}
        onChange={(event) => setAttendanceWindow(event.target.value)}
        error={feedback.errors.attendanceEditWindowHours}
      />
      <Checkbox
        id="self-verify"
        label={t("pages.settings.policies.selfVerify")}
        hint={t("pages.settings.policies.selfVerifyHint")}
        checked={selfVerify}
        onCheckedChange={(checked) => setSelfVerify(checked === true)}
      />
      <TextField
        id="student-code-format"
        label={t("pages.settings.policies.studentCodeFormat")}
        value={studentCodeFormat}
        maxLength={32}
        onChange={(event) => setStudentCodeFormat(event.target.value)}
        error={feedback.errors.studentCodeFormat}
      />
      <Checkbox
        id="cancelled-percent"
        label={t("pages.settings.policies.cancelledPercent")}
        checked={cancelledPercent}
        onCheckedChange={(checked) => setCancelledPercent(checked === true)}
      />
      <div>
        <Button type="submit" loading={busy}>
          {t("common.save")}
        </Button>
      </div>
    </form>
  );
}

export default function SettingsPage() {
  const t = useTranslations();
  const schoolQuery = useSchool();
  const settingsQuery = useSettings();

  if (schoolQuery.isLoading || settingsQuery.isLoading) {
    return (
      <div className="flex flex-col gap-4" aria-busy="true">
        <Skeleton variant="text" className="w-1/3" />
        <Skeleton variant="card" />
      </div>
    );
  }

  if (schoolQuery.isError || settingsQuery.isError) {
    const error = schoolQuery.error ?? settingsQuery.error;
    return (
      <ErrorState
        title={t("pages.settings.title")}
        description={
          error instanceof ApiError && error.status === 403
            ? t("api.noPermission")
            : t("pages.settings.error")
        }
        requestId={error instanceof ApiError ? error.requestId : undefined}
        retryLabel={t("common.retry")}
        onRetry={() => {
          void schoolQuery.refetch();
          void settingsQuery.refetch();
        }}
      />
    );
  }

  const school = schoolQuery.data;
  const settings = settingsQuery.data;
  if (!school || !settings) return null;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-bold text-text">
          {t("pages.settings.title")}
        </h1>
        <p className="mt-1 text-text-muted">
          {t("pages.settings.description")}
        </p>
      </div>

      <Tabs defaultValue="profile">
        <TabsList>
          <TabsTrigger value="profile">
            {t("pages.settings.tabs.profile")}
          </TabsTrigger>
          <TabsTrigger value="locale">
            {t("pages.settings.tabs.locale")}
          </TabsTrigger>
          <TabsTrigger value="policies">
            {t("pages.settings.tabs.policies")}
          </TabsTrigger>
          <TabsTrigger value="storage">
            {t("pages.settings.tabs.storage")}
          </TabsTrigger>
          <TabsTrigger value="grading">
            {t("pages.settings.tabs.grading")}
          </TabsTrigger>
        </TabsList>
        <TabsContent value="profile">
          <ProfileForm key={`profile-${school.version}`} school={school} />
        </TabsContent>
        <TabsContent value="locale">
          <LocaleForm key={`locale-${school.version}`} school={school} />
        </TabsContent>
        <TabsContent value="policies">
          <PoliciesForm
            key={`policies-${settings.version}`}
            settings={settings}
          />
        </TabsContent>
        <TabsContent value="storage">
          <StoragePanel quotaBytes={settings.storageQuotaBytes} />
        </TabsContent>
        <TabsContent value="grading">
          <GradingScalePanel />
        </TabsContent>
      </Tabs>
    </div>
  );
}
