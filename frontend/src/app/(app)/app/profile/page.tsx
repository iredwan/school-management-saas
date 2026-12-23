"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { toast } from "sonner";
import type { SessionInfo } from "@sms/contracts/auth";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  PasswordField,
  passwordStrength,
} from "@/components/ui/password-field";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import {
  changePasswordRequest,
  listSessions,
  revokeOtherSessionsRequest,
  revokeSessionRequest,
} from "@/features/auth/api";
import { ApiError } from "@/lib/api/client";
import { queryKeys } from "@/lib/query-keys";
import { localeCookieString, type Locale } from "@/i18n/locale";
import { useTheme } from "@/lib/use-theme";
import type { ThemePreference } from "@/lib/theme";
import { useCountdown } from "@/lib/use-countdown";

function deviceLabel(session: SessionInfo, unknownLabel: string): string {
  if (!session.userAgent) return unknownLabel;
  return session.userAgent.length > 60
    ? `${session.userAgent.slice(0, 57)}…`
    : session.userAgent;
}

export default function ProfilePage() {
  const t = useTranslations();
  const locale = useLocale();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { preference, setPreference } = useTheme();
  const { seconds, start } = useCountdown();

  // --- Password change -----------------------------------------------------
  const [passwordError, setPasswordError] = React.useState<string | null>(null);
  const [changingPassword, setChangingPassword] = React.useState(false);

  const passwordSchema = React.useMemo(
    () =>
      z
        .object({
          currentPassword: z.string().min(1, t("validation.required")),
          newPassword: z
            .string()
            .min(10, t("validation.passwordLength"))
            .max(128, t("validation.passwordLength")),
          confirmPassword: z.string().min(1, t("validation.required")),
        })
        .refine((values) => values.newPassword === values.confirmPassword, {
          path: ["confirmPassword"],
          message: t("validation.passwordMismatch"),
        }),
    [t],
  );
  type PasswordFormValues = z.infer<typeof passwordSchema>;

  const passwordForm = useForm<PasswordFormValues>({
    resolver: zodResolver(passwordSchema),
    defaultValues: {
      currentPassword: "",
      newPassword: "",
      confirmPassword: "",
    },
  });
  const newPasswordValue = passwordForm.watch("newPassword");
  const strength = passwordStrength(newPasswordValue);
  const strengthLabel =
    newPasswordValue.length === 0
      ? undefined
      : strength === 2
        ? t("password.strong")
        : strength === 1
          ? t("password.fair")
          : t("password.weak");

  async function onSubmitPassword(values: PasswordFormValues): Promise<void> {
    setPasswordError(null);
    setChangingPassword(true);
    try {
      await changePasswordRequest({
        currentPassword: values.currentPassword,
        newPassword: values.newPassword,
      });
      passwordForm.reset();
      await queryClient.invalidateQueries({ queryKey: queryKeys.sessions });
      toast.success(t("profile.success"));
    } catch (caught) {
      if (caught instanceof ApiError) {
        if (caught.code === "VALIDATION_ERROR" && caught.fieldErrors) {
          for (const [field, message] of Object.entries(caught.fieldErrors)) {
            if (field === "currentPassword" || field === "newPassword") {
              passwordForm.setError(field, { message });
            }
          }
        } else if (caught.status === 429) {
          start(caught.retryAfterSeconds ?? 60);
        } else if (caught.status === 403) {
          setPasswordError(caught.message);
        } else {
          setPasswordError(t("api.offline"));
        }
        return;
      }
      setPasswordError(t("api.unexpected"));
    } finally {
      setChangingPassword(false);
    }
  }

  // --- Sessions -------------------------------------------------------------
  const sessionsQuery = useQuery({
    queryKey: queryKeys.sessions,
    queryFn: listSessions,
    staleTime: 0,
  });
  const [busySessionId, setBusySessionId] = React.useState<string | null>(null);
  const [revokingOthers, setRevokingOthers] = React.useState(false);

  async function revokeSession(session: SessionInfo): Promise<void> {
    setBusySessionId(session.id);
    try {
      await revokeSessionRequest(session.id);
      toast.success(t("profile.revoked"));
      if (session.current) {
        queryClient.removeQueries({ queryKey: queryKeys.me });
        router.replace("/login");
        return;
      }
      await queryClient.invalidateQueries({ queryKey: queryKeys.sessions });
    } catch {
      toast.error(t("api.unexpected"), { duration: 8000 });
    } finally {
      setBusySessionId(null);
    }
  }

  async function signOutOthers(): Promise<void> {
    setRevokingOthers(true);
    try {
      const result = await revokeOtherSessionsRequest();
      toast.success(t("profile.signedOutOthers", { count: result.revoked }));
      await queryClient.invalidateQueries({ queryKey: queryKeys.sessions });
    } catch {
      toast.error(t("api.unexpected"), { duration: 8000 });
    } finally {
      setRevokingOthers(false);
    }
  }

  // --- Preferences ----------------------------------------------------------
  function changeLanguage(next: Locale): void {
    document.cookie = localeCookieString(next);
    router.refresh();
  }

  const dateFormatter = React.useMemo(
    () =>
      new Intl.DateTimeFormat(locale, {
        dateStyle: "medium",
        timeStyle: "short",
      }),
    [locale],
  );

  const sessions = sessionsQuery.data?.items ?? [];
  const otherSessions = sessions.filter((session) => !session.current);

  return (
    <div className="flex flex-col gap-8">
      <div>
        <h1 className="text-2xl font-bold text-text">{t("profile.title")}</h1>
        <p className="mt-1 text-text-muted">{t("profile.subtitle")}</p>
      </div>

      <section
        aria-labelledby="password-heading"
        className="rounded-lg border border-border bg-surface p-4 md:p-6"
      >
        <h2 id="password-heading" className="text-lg font-semibold text-text">
          {t("profile.passwordSection")}
        </h2>
        <form
          noValidate
          onSubmit={passwordForm.handleSubmit(onSubmitPassword)}
          className="mt-4 flex max-w-md flex-col gap-4"
        >
          {passwordError ? (
            <Alert variant="danger">{passwordError}</Alert>
          ) : null}
          {seconds > 0 ? (
            <Alert variant="warning">
              {t("api.tooManyRequests", { seconds })}
            </Alert>
          ) : null}
          <PasswordField
            id="currentPassword"
            label={t("profile.currentPassword")}
            autoComplete="current-password"
            showLabel={t("password.show")}
            hideLabel={t("password.hide")}
            error={passwordForm.formState.errors.currentPassword?.message}
            {...passwordForm.register("currentPassword")}
          />
          <PasswordField
            id="newPassword"
            label={t("profile.newPassword")}
            autoComplete="new-password"
            showLabel={t("password.show")}
            hideLabel={t("password.hide")}
            strengthLabel={
              strengthLabel && newPasswordValue.length > 0
                ? `${strengthLabel}`
                : undefined
            }
            error={passwordForm.formState.errors.newPassword?.message}
            {...passwordForm.register("newPassword")}
          />
          <PasswordField
            id="confirmPassword"
            label={t("profile.confirmPassword")}
            autoComplete="new-password"
            showLabel={t("password.show")}
            hideLabel={t("password.hide")}
            error={passwordForm.formState.errors.confirmPassword?.message}
            {...passwordForm.register("confirmPassword")}
          />
          <Button
            type="submit"
            loading={changingPassword}
            disabled={seconds > 0}
            className="self-start"
          >
            {changingPassword ? t("profile.submitting") : t("profile.submit")}
          </Button>
        </form>
      </section>

      <section
        aria-labelledby="sessions-heading"
        className="rounded-lg border border-border bg-surface p-4 md:p-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="sessions-heading" className="text-lg font-semibold text-text">
            {t("profile.sessionsSection")}
          </h2>
          <Button
            variant="secondary"
            loading={revokingOthers}
            disabled={otherSessions.length === 0}
            onClick={() => void signOutOthers()}
          >
            {t("profile.signOutOthers")}
          </Button>
        </div>
        <div className="mt-4">
          {sessionsQuery.isLoading ? (
            <div className="flex flex-col gap-2">
              <span className="sr-only">{t("profile.sessionsLoading")}</span>
              <Skeleton variant="row" />
              <Skeleton variant="row" />
            </div>
          ) : sessions.length === 0 ? (
            <p className="text-sm text-text-muted">
              {t("profile.sessionsEmpty")}
            </p>
          ) : (
            <ul className="flex flex-col divide-y divide-border">
              {sessions.map((session) => {
                const device = deviceLabel(session, t("profile.unknownDevice"));
                return (
                  <li
                    key={session.id}
                    className="flex flex-wrap items-center justify-between gap-3 py-3"
                  >
                    <div className="flex flex-col">
                      <span className="flex items-center gap-2 text-sm font-medium text-text">
                        <span>{device}</span>
                        {session.current ? (
                          <StatusBadge variant="success">
                            {t("profile.current")}
                          </StatusBadge>
                        ) : null}
                      </span>
                      <span className="text-sm text-text-muted">
                        {t("profile.lastSeen", {
                          time: dateFormatter.format(
                            new Date(session.lastSeenAt),
                          ),
                        })}
                      </span>
                    </div>
                    <Button
                      variant="secondary"
                      size="sm"
                      loading={busySessionId === session.id}
                      aria-label={t("profile.revokeLabel", { device })}
                      onClick={() => void revokeSession(session)}
                    >
                      {t("profile.revoke")}
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </section>

      <section
        aria-labelledby="preferences-heading"
        className="rounded-lg border border-border bg-surface p-4 md:p-6"
      >
        <h2
          id="preferences-heading"
          className="text-lg font-semibold text-text"
        >
          {t("profile.preferencesSection")}
        </h2>
        <div className="mt-4 flex max-w-md flex-col gap-4">
          <Select
            id="theme-preference"
            label={t("profile.theme")}
            value={preference}
            onValueChange={(value) => setPreference(value as ThemePreference)}
            options={[
              { value: "system", label: t("theme.system") },
              { value: "light", label: t("theme.light") },
              { value: "dark", label: t("theme.dark") },
            ]}
          />
          <Select
            id="language-preference"
            label={t("profile.language")}
            value={locale}
            onValueChange={(value) => changeLanguage(value as Locale)}
            options={[
              { value: "bn", label: t("language.bn") },
              { value: "en", label: t("language.en") },
            ]}
          />
        </div>
      </section>
    </div>
  );
}
