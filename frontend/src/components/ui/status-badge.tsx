"use client";

import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { AlertCircle, CheckCircle2, Circle, Clock, Info } from "lucide-react";
import { cn } from "@/lib/utils";

export const statusBadgeVariants = cva(
  "inline-flex items-center gap-1 rounded-sm px-2 py-0.5 text-xs font-medium",
  {
    variants: {
      variant: {
        success: "bg-success-subtle text-success",
        warning: "bg-warning-subtle text-warning",
        danger: "bg-danger-subtle text-danger",
        info: "bg-info-subtle text-info",
        neutral: "bg-surface-2 text-text-muted",
      },
    },
    defaultVariants: {
      variant: "neutral",
    },
  },
);

const ICONS = {
  success: CheckCircle2,
  warning: Clock,
  danger: AlertCircle,
  info: Info,
  neutral: Circle,
} as const;

export interface StatusBadgeProps
  extends
    React.ComponentProps<"span">,
    VariantProps<typeof statusBadgeVariants> {
  /** Overrides the default per-variant icon. */
  icon?: React.ReactNode;
}

/** Status is never colour-only: an icon and a text label are always present. */
export function StatusBadge({
  variant = "neutral",
  icon,
  className,
  children,
  ...props
}: StatusBadgeProps) {
  const Icon = ICONS[variant ?? "neutral"];
  return (
    <span
      className={cn(statusBadgeVariants({ variant }), className)}
      {...props}
    >
      {icon ?? <Icon aria-hidden="true" className="size-3.5 shrink-0" />}
      <span>{children}</span>
    </span>
  );
}
