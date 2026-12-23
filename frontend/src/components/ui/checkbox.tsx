"use client";

import * as React from "react";
import { Check, Minus } from "lucide-react";
import { Checkbox as CheckboxPrimitive } from "radix-ui";
import { cn } from "@/lib/utils";
import { fieldDescribedBy } from "./form-field";

export interface CheckboxProps {
  id: string;
  label: string;
  checked?: boolean | "indeterminate";
  defaultChecked?: boolean | "indeterminate";
  onCheckedChange?: (checked: boolean | "indeterminate") => void;
  disabled?: boolean;
  invalid?: boolean;
  hint?: string;
  error?: string;
  className?: string;
}

export function Checkbox({
  id,
  label,
  checked,
  defaultChecked,
  onCheckedChange,
  disabled,
  invalid = false,
  hint,
  error,
  className,
}: CheckboxProps) {
  const describedBy = fieldDescribedBy(id, hint, error);

  return (
    <div className={cn("flex flex-col gap-1", className)}>
      <div className="flex items-start gap-2">
        <CheckboxPrimitive.Root
          id={id}
          checked={checked}
          defaultChecked={defaultChecked}
          onCheckedChange={onCheckedChange}
          disabled={disabled}
          aria-invalid={invalid || error ? true : undefined}
          aria-describedby={describedBy}
          className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-sm border border-border-strong bg-bg text-on-primary data-[state=checked]:border-primary data-[state=checked]:bg-primary data-[state=indeterminate]:border-primary data-[state=indeterminate]:bg-primary disabled:cursor-not-allowed disabled:bg-surface-2 aria-[invalid=true]:border-danger"
        >
          <CheckboxPrimitive.Indicator className="flex items-center justify-center">
            {checked === "indeterminate" ? (
              <Minus aria-hidden="true" className="size-3.5" />
            ) : (
              <Check aria-hidden="true" className="size-3.5" />
            )}
          </CheckboxPrimitive.Indicator>
        </CheckboxPrimitive.Root>
        <label htmlFor={id} className="text-sm text-text">
          {label}
        </label>
      </div>
      {hint ? (
        <p id={`${id}-hint`} className="text-sm text-text-subtle">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={`${id}-error`} role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
