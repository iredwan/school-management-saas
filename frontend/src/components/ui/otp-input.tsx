"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

export interface OtpInputProps {
  value: string;
  onChange: (value: string) => void;
  length?: number;
  label: string;
  /** Per-cell accessible name template, e.g. "Digit {index}". */
  digitLabel: string;
  error?: string;
  disabled?: boolean;
  autoFocusFirst?: boolean;
  id?: string;
}

/** 6-cell one-time-code input (UI Spec §6): paste fill, numeric keypad, arrow keys. */
export function OtpInput({
  value,
  onChange,
  length = 6,
  label,
  digitLabel,
  error,
  disabled = false,
  autoFocusFirst = false,
  id = "otp",
}: OtpInputProps) {
  const inputsRef = React.useRef<Array<HTMLInputElement | null>>([]);
  const digits = Array.from({ length }, (_, index) => value[index] ?? "");
  const errorId = `${id}-error`;

  React.useEffect(() => {
    if (autoFocusFirst) inputsRef.current[0]?.focus();
  }, [autoFocusFirst]);

  function focusCell(index: number): void {
    inputsRef.current[index]?.focus();
  }

  function applyDigits(startIndex: number, incoming: string): void {
    const numeric = incoming.replace(/\D/g, "");
    if (numeric.length === 0) return;
    const next = digits.slice();
    for (let offset = 0; offset < numeric.length; offset += 1) {
      const position = startIndex + offset;
      if (position >= length) break;
      next[position] = numeric[offset] ?? "";
    }
    onChange(next.join("").slice(0, length));
    focusCell(Math.min(startIndex + numeric.length, length - 1));
  }

  function handleChange(index: number, raw: string): void {
    const numeric = raw.replace(/\D/g, "");
    if (numeric.length === 0) {
      const next = digits.slice();
      next[index] = "";
      onChange(next.join(""));
      return;
    }
    if (numeric.length > 1) {
      applyDigits(index, numeric);
      return;
    }
    const next = digits.slice();
    next[index] = numeric;
    onChange(next.join("").slice(0, length));
    if (index < length - 1) focusCell(index + 1);
  }

  function handleKeyDown(
    index: number,
    event: React.KeyboardEvent<HTMLInputElement>,
  ): void {
    if (event.key === "Backspace") {
      if (digits[index]) {
        const next = digits.slice();
        next[index] = "";
        onChange(next.join(""));
      } else if (index > 0) {
        const next = digits.slice();
        next[index - 1] = "";
        onChange(next.join(""));
        focusCell(index - 1);
      }
      event.preventDefault();
    } else if (event.key === "ArrowLeft" && index > 0) {
      focusCell(index - 1);
      event.preventDefault();
    } else if (event.key === "ArrowRight" && index < length - 1) {
      focusCell(index + 1);
      event.preventDefault();
    }
  }

  function handlePaste(event: React.ClipboardEvent<HTMLInputElement>): void {
    const pasted = event.clipboardData.getData("text");
    if (!pasted.replace(/\D/g, "")) return;
    event.preventDefault();
    applyDigits(0, pasted);
  }

  return (
    <div className="flex flex-col gap-1.5">
      <div role="group" aria-label={label} className="flex gap-2">
        {digits.map((digit, index) => (
          <input
            key={index}
            ref={(element) => {
              inputsRef.current[index] = element;
            }}
            id={`${id}-${index}`}
            inputMode="numeric"
            pattern="[0-9]*"
            autoComplete={index === 0 ? "one-time-code" : "off"}
            maxLength={1}
            value={digit}
            disabled={disabled}
            aria-label={digitLabel.replace("{index}", String(index + 1))}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? errorId : undefined}
            onChange={(event) => handleChange(index, event.target.value)}
            onKeyDown={(event) => handleKeyDown(index, event)}
            onPaste={handlePaste}
            className={cn(
              "h-12 w-10 rounded-md border border-border-strong bg-bg text-center text-lg font-semibold text-text focus-visible:border-primary disabled:cursor-not-allowed disabled:bg-surface-2 disabled:text-text-muted",
              error && "border-danger motion-safe:animate-shake",
            )}
          />
        ))}
      </div>
      {error ? (
        <p id={errorId} role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
