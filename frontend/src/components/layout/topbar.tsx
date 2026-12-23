"use client";

import * as React from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Bell, LogOut, Monitor, Moon, Sun, User } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import type { AuthMe } from "@sms/contracts/auth";
import { useTheme } from "@/lib/use-theme";
import type { ThemePreference } from "@/lib/theme";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { MobileMenuButton } from "./sidebar";

const THEME_ICONS: Record<
  ThemePreference,
  React.ComponentType<{ className?: string }>
> = {
  system: Monitor,
  light: Sun,
  dark: Moon,
};

export interface SchoolSwitcherProps {
  memberships: AuthMe["memberships"];
  activeSchoolId: string | null;
  onSwitch: (schoolId: string) => void;
}

/** Shown only when the user belongs to more than one school (AppFlow §1.4). */
export function SchoolSwitcher({
  memberships,
  activeSchoolId,
  onSwitch,
}: SchoolSwitcherProps) {
  const t = useTranslations("shell");
  if (memberships.length <= 1) return null;

  return (
    <div className="flex items-center gap-2">
      <label htmlFor="school-switcher" className="sr-only">
        {t("schoolSwitcher")}
      </label>
      <select
        id="school-switcher"
        value={activeSchoolId ?? ""}
        onChange={(event) => onSwitch(event.target.value)}
        className="h-9 max-w-56 rounded-md border border-border-strong bg-bg px-2 text-sm text-text"
      >
        {memberships.map((membership) => (
          <option
            key={membership.schoolId}
            value={membership.schoolId}
            disabled={membership.status !== "active"}
          >
            {membership.schoolName}
          </option>
        ))}
      </select>
    </div>
  );
}

export interface TopbarProps {
  me: AuthMe;
  mobileMenuOpen: boolean;
  onToggleMobileMenu: () => void;
  onSignOut: () => void;
  onSwitchSchool?: (schoolId: string) => void;
}

export function Topbar({
  me,
  mobileMenuOpen,
  onToggleMobileMenu,
  onSignOut,
  onSwitchSchool,
}: TopbarProps) {
  const t = useTranslations();
  const { preference, cyclePreference } = useTheme();
  const ThemeIcon = THEME_ICONS[preference];
  const activeMembership = me.memberships.find(
    (membership) => membership.schoolId === me.activeSchoolId,
  );

  return (
    <header className="sticky top-0 z-[var(--z-sticky)] flex h-14 items-center justify-between gap-3 border-b border-border bg-surface px-3">
      <div className="flex items-center gap-2">
        <MobileMenuButton open={mobileMenuOpen} onClick={onToggleMobileMenu} />
        {activeMembership ? (
          <span
            className="truncate text-sm font-medium text-text"
            data-testid="active-school"
          >
            {activeMembership.schoolName}
          </span>
        ) : null}
      </div>

      <div className="flex items-center gap-1">
        {onSwitchSchool ? (
          <SchoolSwitcher
            memberships={me.memberships}
            activeSchoolId={me.activeSchoolId}
            onSwitch={onSwitchSchool}
          />
        ) : null}

        <Link
          href="/app/notices"
          aria-label={t("shell.notices")}
          className="flex size-10 items-center justify-center rounded-md text-text-muted hover:bg-surface-2"
        >
          <Bell aria-hidden="true" className="size-5" />
        </Link>

        <button
          type="button"
          onClick={cyclePreference}
          aria-label={`${t("theme.label")}: ${t(`theme.${preference}`)}`}
          title={`${t("theme.label")}: ${t(`theme.${preference}`)}`}
          className="flex size-10 items-center justify-center rounded-md text-text-muted hover:bg-surface-2"
        >
          <ThemeIcon aria-hidden="true" className="size-5" />
        </button>

        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <button
              type="button"
              aria-label={t("shell.profileMenu")}
              className="flex size-10 items-center justify-center rounded-full"
            >
              <Avatar name={me.user.name} size="sm" />
            </button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content
              align="end"
              sideOffset={6}
              className="z-[var(--z-dropdown)] min-w-48 rounded-md border border-border bg-surface p-1 shadow-md"
            >
              <div className="px-2 py-1.5 text-sm">
                <p className="font-medium text-text">{me.user.name}</p>
                <p className="text-text-muted">{me.user.email}</p>
              </div>
              <DropdownMenu.Separator className="my-1 h-px bg-border" />
              <DropdownMenu.Item asChild>
                <Link
                  href="/app/profile"
                  className="flex items-center gap-2 rounded-sm px-2 py-1.5 text-sm text-text outline-none data-[highlighted]:bg-primary-subtle"
                >
                  <User aria-hidden="true" className="size-4" />
                  {t("nav.profile")}
                </Link>
              </DropdownMenu.Item>
              <DropdownMenu.Item
                onSelect={() => onSignOut()}
                className="flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm text-text outline-none data-[highlighted]:bg-primary-subtle"
              >
                <LogOut aria-hidden="true" className="size-4" />
                {t("common.signOut")}
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </div>
    </header>
  );
}

export interface SignOutButtonProps {
  onSignOut: () => void;
}

export function SignOutButton({ onSignOut }: SignOutButtonProps) {
  const t = useTranslations("common");
  return (
    <Button variant="secondary" onClick={onSignOut}>
      {t("signOut")}
    </Button>
  );
}
