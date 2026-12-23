"use client";

import * as React from "react";
import { AlertTriangle, Check, Copy } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "./button";

export interface ErrorStateProps {
  title: string;
  description: string;
  /** Support reference shown in the footer (AppFlow §1.2). */
  requestId?: string;
  retryLabel?: string;
  onRetry?: () => void;
  copyLabel?: string;
  copiedLabel?: string;
  className?: string;
}

export function ErrorState({
  title,
  description,
  requestId,
  retryLabel,
  onRetry,
  copyLabel,
  copiedLabel,
  className,
}: ErrorStateProps) {
  const [copied, setCopied] = React.useState(false);

  async function copyRequestId(): Promise<void> {
    if (
      !requestId ||
      typeof navigator === "undefined" ||
      !navigator.clipboard
    ) {
      return;
    }
    try {
      await navigator.clipboard.writeText(requestId);
      setCopied(true);
    } catch {
      /* clipboard unavailable — the request id is still visible as text */
    }
  }

  return (
    <div
      role="alert"
      className={cn(
        "flex flex-col items-center justify-center gap-3 p-8 text-center",
        className,
      )}
    >
      <AlertTriangle aria-hidden="true" className="size-8 text-danger" />
      <h2 className="text-lg font-semibold text-text">{title}</h2>
      <p className="max-w-prose text-sm text-text-muted">{description}</p>
      {onRetry ? (
        <Button variant="secondary" onClick={onRetry}>
          {retryLabel}
        </Button>
      ) : null}
      {requestId ? (
        <p className="flex items-center gap-2 text-xs text-text-subtle">
          <span>{requestId}</span>
          {copyLabel ? (
            <Button
              size="sm"
              variant="ghost"
              aria-label={copyLabel}
              onClick={() => void copyRequestId()}
            >
              {copied ? (
                <Check aria-hidden="true" className="size-3.5" />
              ) : (
                <Copy aria-hidden="true" className="size-3.5" />
              )}
            </Button>
          ) : null}
          {copied && copiedLabel ? (
            <span role="status" className="text-success">
              {copiedLabel}
            </span>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}
