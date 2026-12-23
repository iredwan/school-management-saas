"use client";

import * as React from "react";
import { Eye, EyeOff } from "lucide-react";
import { cn } from "@/lib/utils";
import { FormField, fieldDescribedBy } from "./form-field";

export interface PasswordFieldProps extends Omit<
  React.ComponentProps<"input">,
  "type"
> {
  id: string;
  label: string;
  hint?: string;
  error?: string;
  /** Accessible labels for the show/hide toggle (i18n-injected). */
  showLabel: string;
  hideLabel: string;
  /** Optional strength hint text, e.g. "Weak — add more characters". */
  strengthLabel?: string;
}

/** 0 = weak, 1 = fair, 2 = strong (length-first, NIST-style). */
export function passwordStrength(password: string): 0 | 1 | 2 {
  if (password.length === 0) return 0;
  let score = 0;
  if (password.length >= 10) score += 1;
  if (password.length >= 14) score += 1;
  if (/[a-z]/.test(password) && /[A-Z]/.test(password)) score += 1;
  if (/\d/.test(password) && /[^A-Za-z0-9]/.test(password)) score += 1;
  if (score >= 3) return 2;
  if (score >= 1) return 1;
  return 0;
}

export function PasswordField({
  id,
  label,
  hint,
  error,
  showLabel,
  hideLabel,
  strengthLabel,
  className,
  ...inputProps
}: PasswordFieldProps) {
  const [visible, setVisible] = React.useState(false);
  const describedBy = fieldDescribedBy(id, hint ?? strengthLabel, error);

  return (
    <FormField id={id} label={label} hint={hint} error={error}>
      <div className="relative flex items-center">
        <input
          id={id}
          type={visible ? "text" : "password"}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          className={cn(
            "h-10 w-full rounded-md border border-border-strong bg-bg pl-3 pr-11 text-base text-text placeholder:text-text-subtle hover:border-text-subtle focus-visible:border-primary disabled:cursor-not-allowed disabled:bg-surface-2 aria-[invalid=true]:border-danger",
            className,
          )}
          {...inputProps}
        />
        <button
          type="button"
          aria-label={visible ? hideLabel : showLabel}
          aria-pressed={visible}
          onClick={() => setVisible((value) => !value)}
          className="absolute right-1 flex size-9 items-center justify-center rounded-md text-text-muted hover:bg-surface-2"
        >
          {visible ? (
            <EyeOff aria-hidden="true" className="size-4" />
          ) : (
            <Eye aria-hidden="true" className="size-4" />
          )}
        </button>
      </div>
      {strengthLabel ? (
        <p
          id={`${id}-strength`}
          aria-live="polite"
          className="text-sm text-text-subtle"
        >
          {strengthLabel}
        </p>
      ) : null}
    </FormField>
  );
}
