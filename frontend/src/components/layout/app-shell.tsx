"use client";

import * as React from "react";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import type { AuthMe } from "@sms/contracts/auth";
import {
  DEFAULT_IDLE_TIMEOUT_MS,
  DEFAULT_IDLE_WARNING_MS,
  IdleTimeoutDialog,
  useIdleTimeout,
} from "./idle-timeout";
import { Sidebar } from "./sidebar";
import { Topbar } from "./topbar";

export interface AppShellProps {
  me: AuthMe;
  children: React.ReactNode;
  onSignOut: () => void | Promise<void>;
  onSwitchSchool?: (schoolId: string) => void | Promise<void>;
  /** Leaves Super Admin support mode (P14-01); shown in the banner. */
  onExitSupport?: () => void | Promise<void>;
  onExtendSession?: () => void | Promise<void>;
  idleTimeoutMs?: number;
  idleWarningMs?: number;
}

export function AppShell({
  me,
  children,
  onSignOut,
  onSwitchSchool,
  onExitSupport,
  onExtendSession,
  idleTimeoutMs = DEFAULT_IDLE_TIMEOUT_MS,
  idleWarningMs = DEFAULT_IDLE_WARNING_MS,
}: AppShellProps) {
  const t = useTranslations("nav");
  const tShell = useTranslations("shell");
  const pathname = usePathname() ?? "/app/dashboard";
  const [collapsed, setCollapsed] = React.useState(false);
  const [mobileOpen, setMobileOpen] = React.useState(false);

  const { warning, extend } = useIdleTimeout({
    idleMs: idleTimeoutMs,
    warningMs: idleWarningMs,
    onTimeout: () => {
      void onSignOut();
    },
  });

  function closeMobile(): void {
    setMobileOpen(false);
    document.getElementById("app-menu-button")?.focus();
  }

  return (
    <div className="flex min-h-screen flex-col">
      <a
        href="#main-content"
        onClick={(event) => {
          event.preventDefault();
          document.getElementById("main-content")?.focus();
        }}
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-[var(--z-toast)] focus:rounded-md focus:bg-primary focus:px-4 focus:py-2 focus:text-on-primary"
      >
        {t("skipToContent")}
      </a>

      {me.support ? (
        <div
          data-testid="support-banner"
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 border-b border-warning bg-warning-subtle px-4 py-2 text-sm text-warning"
        >
          <span>
            {tShell("supportBanner")} — {me.support.schoolName}
          </span>
          {onExitSupport ? (
            <button
              type="button"
              onClick={() => {
                void onExitSupport();
              }}
              className="min-h-9 rounded-md border border-warning px-3 py-1 text-sm font-medium text-warning hover:bg-surface-2"
            >
              {tShell("exitSupport")}
            </button>
          ) : null}
        </div>
      ) : null}

      <div className="flex flex-1">
        <Sidebar
          permissions={me.permissions}
          pathname={pathname}
          collapsed={collapsed}
          onToggleCollapsed={() => setCollapsed((value) => !value)}
          mobileOpen={mobileOpen}
          onCloseMobile={closeMobile}
        />

        <div className="flex min-w-0 flex-1 flex-col">
          <Topbar
            me={me}
            mobileMenuOpen={mobileOpen}
            onToggleMobileMenu={() => setMobileOpen((value) => !value)}
            onSignOut={() => {
              void onSignOut();
            }}
            onSwitchSchool={
              onSwitchSchool
                ? (schoolId) => {
                    void onSwitchSchool(schoolId);
                  }
                : undefined
            }
          />
          <main
            id="main-content"
            tabIndex={-1}
            className="mx-auto w-full max-w-[1280px] flex-1 p-4 md:p-6 lg:p-8"
          >
            {children}
          </main>
        </div>
      </div>

      <IdleTimeoutDialog
        open={warning}
        onStay={() => {
          extend();
          void onExtendSession?.();
        }}
        onSignOut={() => {
          void onSignOut();
        }}
      />
    </div>
  );
}
