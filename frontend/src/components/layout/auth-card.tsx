"use client";

import * as React from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { API_BASE_URL } from "@/lib/api/client";

export interface AuthCardProps {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
}

/** Centered auth screen card (used by all public auth pages). */
export function AuthCard({ title, subtitle, children, footer }: AuthCardProps) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-surface p-4">
      <div className="w-full max-w-md rounded-lg border border-border bg-bg p-6 shadow-sm md:p-8">
        <h1 className="text-2xl font-bold text-text md:text-3xl">{title}</h1>
        {subtitle ? (
          <p className="mt-2 text-sm text-text-muted">{subtitle}</p>
        ) : null}
        <div className="mt-6 flex flex-col gap-4">{children}</div>
        {footer ? (
          <div className="mt-6 flex flex-col gap-2 border-t border-border pt-4 text-sm text-text-muted">
            {footer}
          </div>
        ) : null}
      </div>
    </main>
  );
}

export interface GoogleButtonProps {
  next?: string;
}

/** Starts the backend Google OIDC flow (GET /api/v1/auth/google). */
export function GoogleButton({ next }: GoogleButtonProps) {
  const t = useTranslations("auth.login");
  const url = new URL(`${API_BASE_URL}/auth/google`);
  if (next && next.startsWith("/") && !next.startsWith("//")) {
    url.searchParams.set("next", next);
  }
  return (
    <a
      href={url.toString()}
      className="flex h-10 items-center justify-center gap-2 rounded-md border border-border-strong bg-surface px-4 text-sm font-medium text-text hover:bg-surface-2"
    >
      <svg aria-hidden="true" viewBox="0 0 24 24" className="size-4">
        <path
          fill="currentColor"
          d="M12 11v2.4h5.6c-.24 1.4-1.66 4.1-5.6 4.1a6.1 6.1 0 1 1 0-12.2c1.9 0 3.2.8 3.9 1.5l2-1.9C16.3 3.4 14.4 2.6 12 2.6a9.4 9.4 0 1 0 0 18.8c5.4 0 9-3.8 9-9.1 0-.6-.06-1.1-.16-1.6H12Z"
        />
      </svg>
      {t("google")}
    </a>
  );
}

export function AuthLink({
  href,
  children,
}: {
  href: string;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      className="font-medium text-primary hover:text-primary-hover"
    >
      {children}
    </Link>
  );
}
