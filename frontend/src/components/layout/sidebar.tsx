"use client";

import * as React from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Menu, PanelLeftClose, PanelLeftOpen, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { visibleNavItems } from "./nav-items";

export interface SidebarNavProps {
  permissions: readonly string[];
  pathname: string;
  collapsed?: boolean;
  onNavigate?: () => void;
  id?: string;
}

export function SidebarNav({
  permissions,
  pathname,
  collapsed = false,
  onNavigate,
  id,
}: SidebarNavProps) {
  const t = useTranslations("nav");
  const items = visibleNavItems(permissions);

  return (
    <nav
      id={id}
      aria-label={t("main")}
      className="flex flex-1 flex-col gap-1 p-2"
    >
      {items.map((item) => {
        const active =
          pathname === item.href || pathname.startsWith(`${item.href}/`);
        const Icon = item.icon;
        const label = t(item.labelKey);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            title={collapsed ? label : undefined}
            onClick={onNavigate}
            className={cn(
              "flex min-h-10 items-center gap-3 rounded-md px-3 py-2 text-sm font-medium text-text-muted hover:bg-surface-2 hover:text-text",
              active &&
                "bg-primary-subtle text-primary hover:bg-primary-subtle hover:text-primary",
              collapsed && "justify-center px-2",
            )}
          >
            <Icon aria-hidden="true" className="size-4 shrink-0" />
            <span className={cn(collapsed && "sr-only")}>{label}</span>
          </Link>
        );
      })}
    </nav>
  );
}

export interface SidebarProps {
  permissions: readonly string[];
  pathname: string;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

/** Desktop sidebar (264 / 72 px) plus a mobile drawer below `lg` (§4). */
export function Sidebar({
  permissions,
  pathname,
  collapsed,
  onToggleCollapsed,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  const t = useTranslations("nav");
  const closeButtonRef = React.useRef<HTMLButtonElement>(null);

  React.useEffect(() => {
    if (!mobileOpen) return;
    closeButtonRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onCloseMobile();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mobileOpen, onCloseMobile]);

  return (
    <>
      <aside
        className={cn(
          "hidden shrink-0 border-r border-border bg-surface lg:flex lg:flex-col",
          collapsed ? "w-[72px]" : "w-[264px]",
        )}
      >
        <SidebarNav
          permissions={permissions}
          pathname={pathname}
          collapsed={collapsed}
        />
        <div className="border-t border-border p-2">
          <button
            type="button"
            onClick={onToggleCollapsed}
            aria-label={collapsed ? t("expand") : t("collapse")}
            aria-expanded={!collapsed}
            className="flex min-h-10 w-full items-center justify-center gap-2 rounded-md px-3 py-2 text-sm text-text-muted hover:bg-surface-2 hover:text-text"
          >
            {collapsed ? (
              <PanelLeftOpen aria-hidden="true" className="size-4" />
            ) : (
              <>
                <PanelLeftClose aria-hidden="true" className="size-4" />
                <span>{t("collapse")}</span>
              </>
            )}
          </button>
        </div>
      </aside>

      {mobileOpen ? (
        <div className="fixed inset-0 z-[var(--z-overlay)] lg:hidden">
          <div
            className="absolute inset-0 bg-overlay"
            role="presentation"
            onClick={onCloseMobile}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label={t("main")}
            className="relative z-[var(--z-dialog)] flex h-full w-[264px] flex-col border-r border-border bg-surface"
          >
            <div className="flex h-14 items-center justify-end border-b border-border px-2">
              <button
                ref={closeButtonRef}
                type="button"
                onClick={onCloseMobile}
                aria-label={t("closeMenu")}
                className="flex size-10 items-center justify-center rounded-md text-text-muted hover:bg-surface-2"
              >
                <X aria-hidden="true" className="size-4" />
              </button>
            </div>
            <SidebarNav
              permissions={permissions}
              pathname={pathname}
              onNavigate={onCloseMobile}
            />
          </div>
        </div>
      ) : null}
    </>
  );
}

export interface MobileMenuButtonProps {
  open: boolean;
  onClick: () => void;
}

export function MobileMenuButton({ open, onClick }: MobileMenuButtonProps) {
  const t = useTranslations("nav");
  return (
    <button
      id="app-menu-button"
      type="button"
      onClick={onClick}
      aria-label={open ? t("closeMenu") : t("openMenu")}
      aria-expanded={open}
      aria-controls="app-sidebar"
      className="flex size-10 items-center justify-center rounded-md text-text-muted hover:bg-surface-2 lg:hidden"
    >
      <Menu aria-hidden="true" className="size-5" />
    </button>
  );
}
