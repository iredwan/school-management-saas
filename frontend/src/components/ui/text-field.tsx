"use client";

import * as React from "react";
import { AlertCircle, Check } from "lucide-react";
import { cn } from "@/lib/utils";
import { FormField, fieldDescribedBy } from "./form-field";

export interface TextFieldProps extends Omit<
  React.ComponentProps<"input">,
  "prefix"
> {
  id: string;
  label: string;
  hint?: string;
  error?: string;
  /** Marks the field as valid (optional visual hint + icon). */
  valid?: boolean;
  prefix?: React.ReactNode;
  suffix?: React.ReactNode;
}

export function TextField({
  id,
  label,
  hint,
  error,
  valid = false,
  prefix,
  suffix,
  className,
  disabled,
  readOnly,
  required,
  ...inputProps
}: TextFieldProps) {
  const describedBy = fieldDescribedBy(id, hint, error);

  return (
    <FormField
      id={id}
      label={label}
      hint={hint}
      error={error}
      required={required}
    >
      <div className="relative flex items-center">
        {prefix ? (
          <span className="pointer-events-none absolute left-3 flex items-center text-text-subtle">
            {prefix}
          </span>
        ) : null}
        <input
          id={id}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          disabled={disabled}
          readOnly={readOnly}
          required={required}
          className={cn(
            "h-10 w-full rounded-md border bg-bg px-3 text-base text-text transition-colors duration-[var(--duration-fast)] placeholder:text-text-subtle hover:border-border-strong focus-visible:border-primary disabled:cursor-not-allowed disabled:bg-surface-2 disabled:text-text-muted aria-[invalid=true]:border-danger",
            "border-border-strong",
            prefix ? "pl-9" : null,
            suffix || error || valid ? "pr-9" : null,
            className,
          )}
          {...inputProps}
        />
        <span className="pointer-events-none absolute right-3 flex items-center">
          {error ? (
            <AlertCircle aria-hidden="true" className="size-4 text-danger" />
          ) : valid ? (
            <Check aria-hidden="true" className="size-4 text-success" />
          ) : suffix ? (
            <span className="text-text-subtle">{suffix}</span>
          ) : null}
        </span>
      </div>
    </FormField>
  );
}
