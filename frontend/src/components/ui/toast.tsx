"use client";

import * as React from "react";
import { Toaster as SonnerToaster } from "sonner";

/** UI Spec §6: auto-dismiss 5 s (errors 8 s), pause on hover/focus. */
export const TOAST_DURATION_MS = 5000;
export const TOAST_ERROR_DURATION_MS = 8000;

type ResolvedTheme = "light" | "dark";

function readTheme(): ResolvedTheme {
  if (typeof document === "undefined") return "light";
  return document.documentElement.getAttribute("data-theme") === "dark"
    ? "dark"
    : "light";
}

function subscribeToTheme(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme"],
  });
  return () => observer.disconnect();
}

function getServerTheme(): ResolvedTheme {
  return "light";
}

function useResolvedTheme(): ResolvedTheme {
  return React.useSyncExternalStore(
    subscribeToTheme,
    readTheme,
    getServerTheme,
  );
}

export function Toaster() {
  const theme = useResolvedTheme();
  return (
    <SonnerToaster
      theme={theme}
      position="top-right"
      duration={TOAST_DURATION_MS}
      closeButton
      toastOptions={{
        duration: TOAST_DURATION_MS,
        classNames: {
          toast:
            "rounded-lg border border-border bg-surface text-text shadow-md",
          description: "text-text-muted",
          actionButton: "bg-primary text-on-primary",
          cancelButton: "bg-surface-2 text-text",
        },
      }}
    />
  );
}
