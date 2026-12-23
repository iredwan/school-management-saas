"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/text-field";
import { AuthCard, AuthLink } from "@/components/layout/auth-card";
import { forgotPasswordRequest } from "@/features/auth/api";
import { ApiError } from "@/lib/api/client";
import { useCountdown } from "@/lib/use-countdown";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function ForgotPasswordPage() {
  const t = useTranslations();
  const [sent, setSent] = React.useState(false);
  const [formError, setFormError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const { seconds, start } = useCountdown();

  const schema = React.useMemo(
    () =>
      z.object({
        email: z
          .string()
          .trim()
          .min(1, t("validation.required"))
          .refine((value) => EMAIL_PATTERN.test(value), t("validation.email")),
      }),
    [t],
  );
  type FormValues = z.infer<typeof schema>;

  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { email: "" },
  });

  async function onSubmit(values: FormValues) {
    setFormError(null);
    setSubmitting(true);
    try {
      await forgotPasswordRequest({ email: values.email.trim().toLowerCase() });
      setSent(true);
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 429) {
        start(caught.retryAfterSeconds ?? 60);
      } else {
        setFormError(t("api.offline"));
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthCard
      title={t("auth.forgot.title")}
      subtitle={t("auth.forgot.subtitle")}
      footer={<AuthLink href="/login">{t("auth.forgot.backToLogin")}</AuthLink>}
    >
      {sent ? (
        <Alert variant="success">{t("auth.forgot.success")}</Alert>
      ) : null}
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
        <TextField
          id="email"
          label={t("auth.forgot.email")}
          type="email"
          autoComplete="email"
          error={form.formState.errors.email?.message}
          {...form.register("email")}
        />
        <Button
          type="submit"
          loading={submitting}
          disabled={seconds > 0}
          className="w-full"
        >
          {submitting ? t("auth.forgot.submitting") : t("auth.forgot.submit")}
        </Button>
      </form>
    </AuthCard>
  );
}
