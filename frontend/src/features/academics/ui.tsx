"use client";

import * as React from "react";
import { Info } from "lucide-react";
import { useMe } from "@/features/auth/api";
import { ApiError } from "@/lib/api/client";

/** School Admin check for the academic-structure write actions (UX only). */
export function useCanManageAcademics(): boolean {
  const { data: me } = useMe();
  return me?.permissions.includes("users.manage") === true;
}

/**
 * Shown in place of Delete when a record is referenced: the button is absent
 * and the tooltip explains why (AppFlow §5.5).
 */
export function InUseHint({ reason }: { reason: string }) {
  return (
    <span
      title={reason}
      aria-label={reason}
      role="img"
      className="inline-flex size-8 items-center justify-center rounded-md text-text-subtle"
    >
      <Info aria-hidden="true" className="size-4" />
    </span>
  );
}

export interface FormFeedback {
  readonly banner: string | null;
  readonly errors: Record<string, string>;
}

export const NO_FEEDBACK: FormFeedback = { banner: null, errors: {} };

/** Maps an API failure onto inline field errors / a banner (AppFlow §1.3). */
export function formFeedback(
  error: unknown,
  messages: {
    readonly conflict: string;
    readonly forbidden: string;
    readonly unexpected: string;
  },
): FormFeedback {
  if (error instanceof ApiError) {
    if (error.status === 422 && error.fieldErrors) {
      const errors = error.fieldErrors;
      if (Object.keys(errors).length > 0) {
        return { banner: null, errors };
      }
    }
    if (error.status === 409) {
      return { banner: error.message || messages.conflict, errors: {} };
    }
    if (error.status === 403) {
      return { banner: messages.forbidden, errors: {} };
    }
    return { banner: messages.unexpected, errors: {} };
  }
  return { banner: messages.unexpected, errors: {} };
}

export interface PageStateProps {
  readonly total: number;
  readonly page: number;
  readonly pageSize: number;
  readonly hasFilters: boolean;
  readonly onPrevious: () => void;
  readonly onNext: () => void;
}

/** "Showing a–b of N" plus Previous/Next when the list spans pages. */
export function ListPagination({
  total,
  page,
  pageSize,
  onPrevious,
  onNext,
  labels,
}: PageStateProps & {
  readonly labels: {
    readonly showing: string;
    readonly previous: string;
    readonly next: string;
  };
}) {
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = total === 0 ? 0 : Math.min(total, page * pageSize);
  const totalPages = total === 0 ? 0 : Math.ceil(total / pageSize);
  const showing = labels.showing
    .replace("{from}", String(from))
    .replace("{to}", String(to))
    .replace("{total}", String(total));

  return (
    <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-sm text-text-muted">
      <p aria-live="polite">{showing}</p>
      {totalPages > 1 ? (
        <div className="flex items-center gap-2">
          <button
            type="button"
            className="h-9 rounded-md border border-border-strong px-3 text-sm disabled:opacity-60"
            disabled={page <= 1}
            onClick={onPrevious}
          >
            {labels.previous}
          </button>
          <button
            type="button"
            className="h-9 rounded-md border border-border-strong px-3 text-sm disabled:opacity-60"
            disabled={page >= totalPages}
            onClick={onNext}
          >
            {labels.next}
          </button>
        </div>
      ) : null}
    </div>
  );
}
