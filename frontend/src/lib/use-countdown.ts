"use client";

import * as React from "react";

/** Seconds countdown for 429 / OTP resend cooldowns (AppFlow §1.3). */
export function useCountdown(initialSeconds = 0): {
  seconds: number;
  start: (seconds: number) => void;
  reset: () => void;
} {
  const [seconds, setSeconds] = React.useState(initialSeconds);

  React.useEffect(() => {
    if (seconds <= 0) return;
    const timer = setTimeout(() => {
      setSeconds((value) => Math.max(0, value - 1));
    }, 1000);
    return () => clearTimeout(timer);
  }, [seconds]);

  const start = React.useCallback((value: number) => {
    setSeconds(Math.max(0, Math.ceil(value)));
  }, []);

  const reset = React.useCallback(() => setSeconds(0), []);

  return { seconds, start, reset };
}
