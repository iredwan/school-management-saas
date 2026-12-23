"use client";

import * as React from "react";
import { Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { toast } from "sonner";
import type { LoginInput } from "@sms/contracts/auth";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { PasswordField } from "@/components/ui/password-field";
import { TextField } from "@/components/ui/text-field";
import {
  AuthCard,
  AuthLink,
  GoogleButton,
} from "@/components/layout/auth-card";
import { loginRequest, postAuthPath } from "@/features/auth/api";
import { ApiError } from "@/lib/api/client";
import { queryKeys } from "@/lib/query-keys";
import { useCountdown } from "@/lib/use-countdown";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function LoginPage() {
  return (
    <Suspense fallback={null}>
      <LoginForm />
    </Suspense>
  );
}

function LoginForm() {
  const t = useTranslations();
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const nextParam = searchParams.get("next");
  const resetDone = searchParams.get("reset") === "1";
  const toastShown = React.useRef(false);

  const [formError, setFormError] = React.useState<string | null>(null);
  const [needsTotp, setNeedsTotp] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);
  const { seconds, start } = useCountdown();

  React.useEffect(() => {
    if (resetDone && !toastShown.current) {
      toastShown.current = true;
      toast.success(t("auth.login.passwordUpdated"));
    }
  }, [resetDone, t]);

  const schema = React.useMemo(
    () =>
      z.object({
        email: z
          .string()
          .trim()
          .min(1, t("validation.required"))
          .refine((value) => EMAIL_PATTERN.test(value), t("validation.email")),
        password: z.string().min(1, t("validation.required")),
        rememberMe: z.boolean().optional(),
        totpCode: z.string().optional(),
        recoveryCode: z.string().optional(),
      }),
    [t],
  );

  type FormValues = z.infer<typeof schema>;

  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      email: "",
      password: "",
      rememberMe: false,
      totpCode: "",
      recoveryCode: "",
    },
  });

  async function onSubmit(values: FormValues) {
    if (needsTotp && !values.totpCode && !values.recoveryCode) {
      setFormError(t("auth.login.totpRequired"));
      return;
    }
    setFormError(null);
    setSubmitting(true);
    try {
      const payload: LoginInput = {
        email: values.email.trim().toLowerCase(),
        password: values.password,
        ...(values.rememberMe ? { rememberMe: true } : {}),
        ...(values.totpCode && values.totpCode.trim().length > 0
          ? { totpCode: values.totpCode.trim() }
          : {}),
        ...(values.recoveryCode && values.recoveryCode.trim().length > 0
          ? { recoveryCode: values.recoveryCode.trim() }
          : {}),
      };
      const me = await loginRequest(payload);
      queryClient.setQueryData(queryKeys.me, me);
      router.replace(postAuthPath(me, nextParam));
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.status === 401) {
          if (/verification code/i.test(error.message)) {
            setNeedsTotp(true);
            setFormError(t("auth.login.totpRequired"));
          } else {
            setFormError(t("auth.login.invalid"));
          }
        } else if (error.code === "EMAIL_NOT_VERIFIED") {
          router.push(
            `/verify-email?email=${encodeURIComponent(values.email)}`,
          );
        } else if (error.status === 403) {
          setFormError(t("auth.login.suspended"));
        } else if (error.code === "VALIDATION_ERROR" && error.fieldErrors) {
          for (const [field, message] of Object.entries(error.fieldErrors)) {
            if (field === "email" || field === "password") {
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
      title={t("auth.login.title")}
      subtitle={t("auth.login.subtitle")}
      footer={
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <AuthLink href="/forgot-password">
              {t("auth.login.forgot")}
            </AuthLink>
            <span>
              {t("auth.login.noAccount")}{" "}
              <AuthLink href="/register">
                {t("auth.login.registerLink")}
              </AuthLink>
            </span>
          </div>
        </>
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
          id="email"
          label={t("auth.login.email")}
          type="email"
          autoComplete="email"
          error={form.formState.errors.email?.message}
          {...form.register("email")}
        />
        <PasswordField
          id="password"
          label={t("auth.login.password")}
          autoComplete="current-password"
          showLabel={t("password.show")}
          hideLabel={t("password.hide")}
          error={form.formState.errors.password?.message}
          {...form.register("password")}
        />

        {needsTotp ? (
          <>
            <TextField
              id="totpCode"
              label={t("auth.login.totpCode")}
              hint={t("auth.login.totpHint")}
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              {...form.register("totpCode")}
            />
            <TextField
              id="recoveryCode"
              label={t("auth.login.recoveryCode")}
              hint={t("auth.login.recoveryCodeHint")}
              autoComplete="off"
              {...form.register("recoveryCode")}
            />
          </>
        ) : null}

        <Checkbox
          id="rememberMe"
          label={t("auth.login.rememberMe")}
          checked={form.watch("rememberMe") ?? false}
          onCheckedChange={(checked) =>
            form.setValue("rememberMe", checked === true)
          }
        />

        <Button
          type="submit"
          loading={submitting}
          disabled={seconds > 0}
          className="w-full"
        >
          {submitting ? t("auth.login.submitting") : t("auth.login.submit")}
        </Button>
      </form>

      <GoogleButton next={nextParam ?? undefined} />
    </AuthCard>
  );
}
