"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";

export const DEFAULT_IDLE_TIMEOUT_MS = 60 * 60 * 1000;
export const DEFAULT_IDLE_WARNING_MS = 5 * 60 * 1000;

const ACTIVITY_EVENTS = [
  "pointerdown",
  "keydown",
  "mousemove",
  "scroll",
  "touchstart",
] as const;

export interface UseIdleTimeoutOptions {
  idleMs: number;
  warningMs: number;
  onTimeout: () => void;
  enabled?: boolean;
}

/** Idle warning at T-5 min, timeout at T (AppFlow §1.4, §7.4). */
export function useIdleTimeout({
  idleMs,
  warningMs,
  onTimeout,
  enabled = true,
}: UseIdleTimeoutOptions): { warning: boolean; extend: () => void } {
  const [warning, setWarning] = React.useState(false);
  const warningTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const timeoutTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const onTimeoutRef = React.useRef(onTimeout);

  React.useEffect(() => {
    onTimeoutRef.current = onTimeout;
  }, [onTimeout]);

  const clearTimers = React.useCallback(() => {
    if (warningTimer.current) clearTimeout(warningTimer.current);
    if (timeoutTimer.current) clearTimeout(timeoutTimer.current);
    warningTimer.current = null;
    timeoutTimer.current = null;
  }, []);

  const start = React.useCallback(() => {
    clearTimers();
    const warningDelay = Math.max(0, idleMs - warningMs);
    warningTimer.current = setTimeout(() => setWarning(true), warningDelay);
    timeoutTimer.current = setTimeout(() => {
      setWarning(false);
      onTimeoutRef.current();
    }, idleMs);
  }, [clearTimers, idleMs, warningMs]);

  const extend = React.useCallback(() => {
    setWarning(false);
    start();
  }, [start]);

  React.useEffect(() => {
    if (!enabled) return;
    start();
    const onActivity = () => start();
    for (const event of ACTIVITY_EVENTS) {
      window.addEventListener(event, onActivity, { passive: true });
    }
    return () => {
      clearTimers();
      for (const event of ACTIVITY_EVENTS) {
        window.removeEventListener(event, onActivity);
      }
    };
  }, [clearTimers, enabled, start]);

  return { warning, extend };
}

export interface IdleTimeoutDialogProps {
  open: boolean;
  onStay: () => void;
  onSignOut: () => void;
}

export function IdleTimeoutDialog({
  open,
  onStay,
  onSignOut,
}: IdleTimeoutDialogProps) {
  const t = useTranslations("shell");
  const tCommon = useTranslations("common");

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onStay();
      }}
    >
      <DialogContent
        title={t("idleTitle")}
        description={t("idleBody")}
        closeLabel={tCommon("close")}
        footer={
          <>
            <Button variant="secondary" onClick={onSignOut}>
              {t("signOut")}
            </Button>
            <Button onClick={onStay}>{t("staySignedIn")}</Button>
          </>
        }
      />
    </Dialog>
  );
}
