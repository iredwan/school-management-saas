"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import type { RegisterInput } from "@sms/contracts/auth";
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "@sms/contracts/auth";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  PasswordField,
  passwordStrength,
} from "@/components/ui/password-field";
import { TextField } from "@/components/ui/text-field";
import {
  AuthCard,
  AuthLink,
  GoogleButton,
} from "@/components/layout/auth-card";
import { registerRequest } from "@/features/auth/api";
import { ApiError } from "@/lib/api/client";
import { useCountdown } from "@/lib/use-countdown";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function RegisterPage() {
  const t = useTranslations();
  const router = useRouter();
  const [formError, setFormError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const { seconds, start } = useCountdown();

  const schema = React.useMemo(
    () =>
      z.object({
        name: z.string().trim().min(1, t("validation.name")),
        schoolName: z.string().trim().min(2, t("validation.schoolName")),
        email: z
          .string()
          .trim()
          .min(1, t("validation.required"))
          .refine((value) => EMAIL_PATTERN.test(value), t("validation.email")),
        password: z
          .string()
          .min(1)
          .min(PASSWORD_MIN_LENGTH, t("validation.passwordLength"))
          .max(PASSWORD_MAX_LENGTH, t("validation.passwordLength")),
      }),
    [t],
  );

  type FormValues = z.infer<typeof schema>;

  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { name: "", schoolName: "", email: "", password: "" },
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
      const payload: RegisterInput = {
        name: values.name.trim(),
        schoolName: values.schoolName.trim(),
        email: values.email.trim().toLowerCase(),
        password: values.password,
      };
      await registerRequest(payload);
      router.push(`/verify-email?email=${encodeURIComponent(payload.email)}`);
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.code === "VALIDATION_ERROR" && error.fieldErrors) {
          for (const [field, message] of Object.entries(error.fieldErrors)) {
            if (
              field === "name" ||
              field === "schoolName" ||
              field === "email" ||
              field === "password"
            ) {
              form.setError(field, { message });
            }
          }
        } else if (error.status === 429) {
          start(error.retryAfterSeconds ?? 60);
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

  return (
    <AuthCard
      title={t("auth.register.title")}
      subtitle={t("auth.register.subtitle")}
      footer={
        <span>
          {t("auth.register.hasAccount")}{" "}
          <AuthLink href="/login">{t("auth.register.loginLink")}</AuthLink>
        </span>
      }
    >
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
          id="name"
          label={t("auth.register.name")}
          autoComplete="name"
          error={form.formState.errors.name?.message}
          {...form.register("name")}
        />
        <TextField
          id="email"
          label={t("auth.register.email")}
          type="email"
          autoComplete="email"
          error={form.formState.errors.email?.message}
          {...form.register("email")}
        />
        <TextField
          id="schoolName"
          label={t("auth.register.schoolName")}
          autoComplete="organization"
          error={form.formState.errors.schoolName?.message}
          {...form.register("schoolName")}
        />
        <PasswordField
          id="password"
          label={t("auth.register.password")}
          hint={t("auth.register.passwordHint")}
          autoComplete="new-password"
          showLabel={t("password.show")}
          hideLabel={t("password.hide")}
          strengthLabel={strengthLabel}
          error={form.formState.errors.password?.message}
          {...form.register("password")}
        />

        <Button
          type="submit"
          loading={submitting}
          disabled={seconds > 0}
          className="w-full"
        >
          {submitting
            ? t("auth.register.submitting")
            : t("auth.register.submit")}
        </Button>
      </form>

      <GoogleButton />
    </AuthCard>
  );
}
