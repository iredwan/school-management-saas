"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import type { AttendanceStatus } from "@sms/contracts/enums";
import { cn } from "@/lib/utils";

export const ATTENDANCE_STATUSES: readonly AttendanceStatus[] = [
  "present",
  "absent",
  "late",
  "excused",
];

/**
 * Segmented status control (AppFlow §5.6): one button per status, all
 * touch targets ≥ 44 px (03_UI_Spec §4), state exposed with `aria-pressed`
 * and the colour is never the only signal (each button has a text label).
 */
export function AttendanceStatusControl({
  value,
  onChange,
  studentName,
  disabled = false,
}: {
  value: AttendanceStatus;
  onChange: (next: AttendanceStatus) => void;
  studentName: string;
  disabled?: boolean;
}) {
  const t = useTranslations("attendance.statusLabel");
  return (
    <div
      role="group"
      aria-label={studentName}
      className="inline-flex overflow-hidden rounded-md border border-border-strong"
    >
      {ATTENDANCE_STATUSES.map((status) => {
        const active = value === status;
        return (
          <button
            key={status}
            type="button"
            aria-pressed={active}
            disabled={disabled}
            onClick={() => onChange(status)}
            className={cn(
              "min-h-11 min-w-11 border-r border-border-strong px-3 text-sm font-medium last:border-r-0",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2",
              active
                ? status === "present"
                  ? "bg-success text-on-primary"
                  : status === "absent"
                    ? "bg-danger text-on-primary"
                    : status === "late"
                      ? "bg-warning text-on-primary"
                      : "bg-info text-on-primary"
                : "bg-surface text-text-muted hover:bg-surface-2",
            )}
          >
            {t(status)}
          </button>
        );
      })}
    </div>
  );
}

/** Live count bar: "Present N · Absent N · Late N · Excused N". */
export function AttendanceCountsBar({
  counts,
}: {
  counts: {
    present: number;
    absent: number;
    late: number;
    excused: number;
  };
}) {
  const t = useTranslations("attendance.counts");
  return (
    <div
      className="flex flex-wrap gap-2 text-sm"
      aria-live="polite"
      aria-atomic="true"
    >
      <span className="rounded-full bg-success-subtle px-3 py-1 font-medium text-success">
        {t("present", { count: counts.present })}
      </span>
      <span className="rounded-full bg-danger-subtle px-3 py-1 font-medium text-danger">
        {t("absent", { count: counts.absent })}
      </span>
      <span className="rounded-full bg-warning-subtle px-3 py-1 font-medium text-warning">
        {t("late", { count: counts.late })}
      </span>
      <span className="rounded-full bg-info-subtle px-3 py-1 font-medium text-info">
        {t("excused", { count: counts.excused })}
      </span>
    </div>
  );
}

/** Tailwind class for the 44 px minimum touch target on this page. */
export const TOUCH_TARGET_CLASS = "min-h-11 min-w-11";
