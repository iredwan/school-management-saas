"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

export interface SkeletonProps {
  variant?: "text" | "row" | "card" | "circle";
  className?: string;
}

const VARIANT_CLASSES = {
  text: "h-4 w-full rounded-sm",
  row: "h-10 w-full rounded-md",
  card: "h-32 w-full rounded-lg",
  circle: "size-10 rounded-full",
} as const;

/** Loading placeholder; the shimmer animation is disabled under reduced motion. */
export function Skeleton({ variant = "text", className }: SkeletonProps) {
  return (
    <div
      aria-hidden="true"
      data-skeleton={variant}
      className={cn(
        "bg-surface-2 motion-safe:animate-pulse",
        VARIANT_CLASSES[variant],
        className,
      )}
    />
  );
}
