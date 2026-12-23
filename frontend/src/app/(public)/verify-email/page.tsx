"use client";

import * as React from "react";
import { Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { OtpInput } from "@/components/ui/otp-input";
import { AuthCard, AuthLink } from "@/components/layout/auth-card";
import {
  postAuthPath,
  resendVerificationRequest,
  verifyEmailRequest,
} from "@/features/auth/api";
import { ApiError } from "@/lib/api/client";
import { queryKeys } from "@/lib/query-keys";
import { useCountdown } from "@/lib/use-countdown";

export default function VerifyEmailPage() {
  return (
    <Suspense fallback={null}>
      <VerifyEmailForm />
    </Suspense>
  );
}

function attemptsLeft(message: string): number | null {
  const match = /(\d+)\s+attempts?\s+left/i.exec(message);
  return match?.[1] ? Number.parseInt(match[1], 10) : null;
}

function VerifyEmailForm() {
  const t = useTranslations();
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const email = searchParams.get("email") ?? "";
  const resendCooldown = useCountdown(60);

  const [code, setCode] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [info, setInfo] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const [resending, setResending] = React.useState(false);

  async function onVerify(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setInfo(null);
    if (code.length !== 6) {
      setError(t("validation.otp"));
      return;
    }
    setSubmitting(true);
    try {
      const me = await verifyEmailRequest({ email, code });
      queryClient.setQueryData(queryKeys.me, me);
      router.replace(postAuthPath(me));
    } catch (caught) {
      if (caught instanceof ApiError) {
        if (caught.code === "OTP_INVALID") {
          if (/too many/i.test(caught.message)) {
            setError(t("auth.verify.locked"));
          } else {
            const left = attemptsLeft(caught.message);
            setError(
              left !== null
                ? t("auth.verify.wrongCode", { attempts: left })
                : t("auth.verify.wrongCodeNoAttempts"),
            );
          }
        } else if (caught.code === "OTP_EXPIRED") {
          setError(t("auth.verify.expired"));
        } else if (caught.code === "VALIDATION_ERROR") {
          setError(caught.fieldErrors?.code ?? t("validation.otp"));
        } else if (caught.status === 429) {
          resendCooldown.start(caught.retryAfterSeconds ?? 60);
        } else {
          setError(t("api.offline"));
        }
        return;
      }
      setError(t("api.unexpected"));
    } finally {
      setSubmitting(false);
    }
  }

  async function onResend() {
    setError(null);
    setInfo(null);
    setResending(true);
    try {
      await resendVerificationRequest({ email });
      setInfo(t("auth.verify.resent"));
      setCode("");
      resendCooldown.start(60);
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 429) {
        resendCooldown.start(caught.retryAfterSeconds ?? 60);
      } else {
        setInfo(t("auth.verify.sendFailed"));
      }
    } finally {
      setResending(false);
    }
  }

  if (!email) {
    return (
      <AuthCard title={t("auth.verify.title")}>
        <Alert variant="warning">{t("auth.verify.missingEmail")}</Alert>
        <AuthLink href="/login">{t("auth.verify.backToLogin")}</AuthLink>
      </AuthCard>
    );
  }

  return (
    <AuthCard
      title={t("auth.verify.title")}
      subtitle={t("auth.verify.subtitle", { email })}
      footer={<AuthLink href="/login">{t("auth.verify.backToLogin")}</AuthLink>}
    >
      <form noValidate onSubmit={onVerify} className="flex flex-col gap-4">
        {error ? <Alert variant="danger">{error}</Alert> : null}
        {info ? <Alert variant="success">{info}</Alert> : null}
        <FormField
          id="otp"
          label={t("auth.verify.codeLabel")}
          error={undefined}
        >
          <OtpInput
            id="otp"
            value={code}
            onChange={(next) => {
              setCode(next);
              if (error) setError(null);
            }}
            label={t("auth.verify.codeLabel")}
            digitLabel={t("auth.verify.digitLabel")}
            error={error ?? undefined}
            disabled={submitting}
            autoFocusFirst
          />
        </FormField>
        <Button type="submit" loading={submitting} className="w-full">
          {submitting ? t("auth.verify.submitting") : t("auth.verify.submit")}
        </Button>
      </form>

      <Button
        variant="secondary"
        loading={resending}
        disabled={resendCooldown.seconds > 0}
        onClick={() => void onResend()}
        className="w-full"
      >
        {resendCooldown.seconds > 0
          ? t("auth.verify.resendIn", { seconds: resendCooldown.seconds })
          : t("auth.verify.resend")}
      </Button>
    </AuthCard>
  );
}
