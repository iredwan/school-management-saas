"use client";

import * as React from "react";
import { Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  PasswordField,
  passwordStrength,
} from "@/components/ui/password-field";
import { AuthCard, AuthLink } from "@/components/layout/auth-card";
import { resetPasswordRequest } from "@/features/auth/api";
import { ApiError } from "@/lib/api/client";
import { useCountdown } from "@/lib/use-countdown";

export default function ResetPasswordPage() {
  return (
    <Suspense fallback={null}>
      <ResetPasswordForm />
    </Suspense>
  );
}

function ResetPasswordForm() {
  const t = useTranslations();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [token] = React.useState(() => searchParams.get("token") ?? "");
  const [tokenInvalid, setTokenInvalid] = React.useState(token.length === 0);
  const [formError, setFormError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const { seconds, start } = useCountdown();

  // AppFlow §4: the reset token never stays in the URL.
  React.useEffect(() => {
    if (
      typeof window !== "undefined" &&
      window.location.search.includes("token=")
    ) {
      window.history.replaceState(null, "", window.location.pathname);
    }
  }, []);

  const schema = React.useMemo(
    () =>
      z
        .object({
          password: z
            .string()
            .min(10, t("validation.passwordLength"))
            .max(128, t("validation.passwordLength")),
          confirmPassword: z.string().min(1, t("validation.required")),
        })
        .refine((values) => values.password === values.confirmPassword, {
          path: ["confirmPassword"],
          message: t("validation.passwordMismatch"),
        }),
    [t],
  );
  type FormValues = z.infer<typeof schema>;

  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { password: "", confirmPassword: "" },
  });
  const passwordValue = form.watch("password");
  const strength = passwordStrength(passwordValue);
  const strengthLabel =
    passwordValue.length === 0
      ? undefined
      : strength === 2
        ? t("password.strong")
        : strength === 1
          ? t("password.fair")
          : t("password.weak");

  async function onSubmit(values: FormValues) {
    setFormError(null);
    setSubmitting(true);
    try {
      await resetPasswordRequest({ token, password: values.password });
      router.replace("/login?reset=1");
    } catch (caught) {
      if (caught instanceof ApiError) {
        if (caught.code === "VALIDATION_ERROR" && caught.fieldErrors?.token) {
          setTokenInvalid(true);
        } else if (
          caught.code === "VALIDATION_ERROR" &&
          caught.fieldErrors?.password
        ) {
          form.setError("password", { message: caught.fieldErrors.password });
        } else if (caught.status === 429) {
          start(caught.retryAfterSeconds ?? 60);
        } else {
          setFormError(t("api.offline"));
        }
        return;
      }
      setFormError(t("api.unexpected"));
    } finally {
      setSubmitting(false);
    }
  }

  if (tokenInvalid) {
    return (
      <AuthCard title={t("auth.reset.title")}>
        <Alert variant="danger">{t("auth.reset.invalidToken")}</Alert>
        <AuthLink href="/forgot-password">
          {t("auth.reset.requestNew")}
        </AuthLink>
      </AuthCard>
    );
  }

  return (
    <AuthCard title={t("auth.reset.title")} subtitle={t("auth.reset.subtitle")}>
      <form
        noValidate
        onSubmit={form.handleSubmit(onSubmit)}
        className="flex flex-col gap-4"
      >
        {formError ? <Alert variant="danger">{formError}</Alert> : null}
        {seconds > 0 ? (
          <Alert variant="warning">
            {t("api.tooManyRequests", { seconds })}
          </Alert>
        ) : null}
        <PasswordField
          id="password"
          label={t("auth.reset.newPassword")}
          autoComplete="new-password"
          showLabel={t("password.show")}
          hideLabel={t("password.hide")}
          strengthLabel={strengthLabel}
          error={form.formState.errors.password?.message}
          {...form.register("password")}
        />
        <PasswordField
          id="confirmPassword"
          label={t("auth.reset.confirmPassword")}
          autoComplete="new-password"
          showLabel={t("password.show")}
          hideLabel={t("password.hide")}
          error={form.formState.errors.confirmPassword?.message}
          {...form.register("confirmPassword")}
        />
        <Button
          type="submit"
          loading={submitting}
          disabled={seconds > 0}
          className="w-full"
        >
          {submitting ? t("auth.reset.submitting") : t("auth.reset.submit")}
        </Button>
      </form>
    </AuthCard>
  );
}
