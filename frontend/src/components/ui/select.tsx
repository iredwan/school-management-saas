"use client";

import * as React from "react";
import { Check, ChevronDown, Loader2 } from "lucide-react";
import { Select as SelectPrimitive } from "radix-ui";
import { cn } from "@/lib/utils";
import { FormField, fieldDescribedBy } from "./form-field";

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SelectProps {
  id: string;
  label: string;
  options: readonly SelectOption[];
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  placeholder?: string;
  /** Text shown when there are no options ("No matches"). */
  emptyText?: string;
  hint?: string;
  error?: string;
  disabled?: boolean;
  loading?: boolean;
  className?: string;
}

export function Select({
  id,
  label,
  options,
  value,
  defaultValue,
  onValueChange,
  placeholder,
  emptyText,
  hint,
  error,
  disabled = false,
  loading = false,
  className,
}: SelectProps) {
  const describedBy = fieldDescribedBy(id, hint, error);

  return (
    <FormField
      id={id}
      label={label}
      hint={hint}
      error={error}
      className={className}
    >
      <SelectPrimitive.Root
        value={value}
        defaultValue={defaultValue}
        onValueChange={onValueChange}
        disabled={disabled || loading}
      >
        <SelectPrimitive.Trigger
          id={id}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          className={cn(
            "flex h-10 w-full items-center justify-between rounded-md border border-border-strong bg-bg px-3 text-left text-base text-text hover:border-text-subtle focus-visible:border-primary disabled:cursor-not-allowed disabled:bg-surface-2 aria-[invalid=true]:border-danger",
          )}
        >
          <SelectPrimitive.Value placeholder={placeholder} />
          {loading ? (
            <Loader2
              aria-hidden="true"
              className="size-4 motion-safe:animate-spin"
            />
          ) : (
            <ChevronDown
              aria-hidden="true"
              className="size-4 text-text-muted"
            />
          )}
        </SelectPrimitive.Trigger>
        <SelectPrimitive.Portal>
          <SelectPrimitive.Content
            position="popper"
            sideOffset={4}
            // The list is portaled to <body>: it must sit above the modal
            // overlay (--z-overlay, 30) so a Select inside a Dialog stays
            // clickable. It shares the dialog layer (40) and is mounted after
            // the dialog in the DOM, so it paints above the dialog content.
            className="z-[var(--z-dialog)] max-h-64 min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-md border border-border bg-surface shadow-md"
          >
            <SelectPrimitive.Viewport className="p-1">
              {options.length === 0 ? (
                <p className="px-2 py-1.5 text-sm text-text-subtle">
                  {emptyText}
                </p>
              ) : (
                options.map((option) => (
                  <SelectPrimitive.Item
                    key={option.value}
                    value={option.value}
                    disabled={option.disabled}
                    className="flex cursor-pointer items-center justify-between rounded-sm px-2 py-1.5 text-sm text-text outline-none data-[highlighted]:bg-primary-subtle data-[disabled]:cursor-not-allowed data-[disabled]:opacity-60"
                  >
                    <SelectPrimitive.ItemText>
                      {option.label}
                    </SelectPrimitive.ItemText>
                    <SelectPrimitive.ItemIndicator>
                      <Check
                        aria-hidden="true"
                        className="size-4 text-primary"
                      />
                    </SelectPrimitive.ItemIndicator>
                  </SelectPrimitive.Item>
                ))
              )}
            </SelectPrimitive.Viewport>
          </SelectPrimitive.Content>
        </SelectPrimitive.Portal>
      </SelectPrimitive.Root>
    </FormField>
  );
}
