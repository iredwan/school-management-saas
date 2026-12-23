"use client";

import * as React from "react";
import Link from "next/link";
import { AlertCircle } from "lucide-react";

export interface StatusPageProps {
  code: string;
  title: string;
  description: string;
  /** Optional secondary action (e.g. sign out on /no-school). */
  action?: React.ReactNode;
  homeHref?: string;
  homeLabel?: string;
}

/** Full-page status screen for /403, /404, /500, /no-school, /suspended. */
export function StatusPage({
  code,
  title,
  description,
  action,
  homeHref,
  homeLabel,
}: StatusPageProps) {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-4 bg-surface p-6 text-center">
      <AlertCircle aria-hidden="true" className="size-10 text-text-subtle" />
      <p className="text-sm font-medium text-text-subtle">{code}</p>
      <h1 className="text-2xl font-bold text-text">{title}</h1>
      <p className="max-w-prose text-sm text-text-muted">{description}</p>
      <div className="mt-2 flex flex-wrap items-center justify-center gap-3">
        {action}
        {homeHref && homeLabel ? (
          <Link
            href={homeHref}
            className="text-sm font-medium text-primary hover:text-primary-hover"
          >
            {homeLabel}
          </Link>
        ) : null}
      </div>
    </main>
  );
}
