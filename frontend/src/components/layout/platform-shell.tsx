"use client";

import * as React from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Building2, ScrollText, Users } from "lucide-react";
import type { AuthMe } from "@sms/contracts/auth";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export interface PlatformShellProps {
  me: AuthMe;
  pathname: string;
  children: React.ReactNode;
  onSignOut: () => void | Promise<void>;
}

const PLATFORM_NAV = [
  {
    href: "/platform/schools",
    labelKey: "platform.nav.schools",
    icon: Building2,
  },
  { href: "/platform/users", labelKey: "platform.nav.users", icon: Users },
  {
    href: "/platform/audit-logs",
    labelKey: "platform.nav.auditLogs",
    icon: ScrollText,
  },
] as const;

/**
 * Platform administration shell (P14-02, AppFlow §5.12): Super Admin only.
 * A minimal header with the three platform sections and sign-out — no school
 * sidebar, because the platform context has no active school.
 */
export function PlatformShell({
  me,
  pathname,
  children,
  onSignOut,
}: PlatformShellProps) {
  const t = useTranslations();

  return (
    <div className="flex min-h-screen flex-col">
      <a
        href="#platform-content"
        onClick={(event) => {
          event.preventDefault();
          document.getElementById("platform-content")?.focus();
        }}
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-[var(--z-toast)] focus:rounded-md focus:bg-primary focus:px-4 focus:py-2 focus:text-on-primary"
      >
        {t("nav.skipToContent")}
      </a>

      <header className="sticky top-0 z-[var(--z-sticky)] flex h-14 items-center justify-between gap-3 border-b border-border bg-surface px-4">
        <div className="flex min-w-0 items-center gap-4">
          <span className="text-sm font-semibold text-text">
            {t("platform.title")}
          </span>
          <nav aria-label={t("platform.nav.label")} className="flex gap-1">
            {PLATFORM_NAV.map((item) => {
              const active =
                pathname === item.href || pathname.startsWith(`${item.href}/`);
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "flex min-h-10 items-center gap-2 rounded-md px-3 py-2 text-sm font-medium text-text-muted hover:bg-surface-2 hover:text-text",
                    active &&
                      "bg-primary-subtle text-primary hover:bg-primary-subtle hover:text-primary",
                  )}
                >
                  <Icon aria-hidden="true" className="size-4 shrink-0" />
                  <span className="hidden sm:inline">{t(item.labelKey)}</span>
                </Link>
              );
            })}
          </nav>
        </div>
        <div className="flex items-center gap-3">
          <span className="hidden text-sm text-text-muted sm:inline">
            {me.user.name}
          </span>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              void onSignOut();
            }}
          >
            {t("platform.signOut")}
          </Button>
        </div>
      </header>

      <main
        id="platform-content"
        tabIndex={-1}
        className="mx-auto w-full max-w-[1280px] flex-1 p-4 md:p-6 lg:p-8"
      >
        {children}
      </main>
    </div>
  );
}
