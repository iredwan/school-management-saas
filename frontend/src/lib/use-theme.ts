"use client";

import * as React from "react";
import {
  THEME_COOKIE,
  parseThemePreference,
  resolveTheme,
  themeCookieString,
  type ResolvedTheme,
  type ThemePreference,
} from "./theme";

const THEME_EVENT = "sms:theme-change";

function readCookiePreference(): ThemePreference {
  if (typeof document === "undefined") return "system";
  const match = new RegExp(`(?:^|;\\s*)${THEME_COOKIE}=([^;]*)`).exec(
    document.cookie,
  );
  return parseThemePreference(
    match?.[1] ? decodeURIComponent(match[1]) : undefined,
  );
}

function subscribe(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme"],
  });
  window.addEventListener(THEME_EVENT, onChange);
  return () => {
    observer.disconnect();
    window.removeEventListener(THEME_EVENT, onChange);
  };
}

export function applyThemePreference(
  preference: ThemePreference,
): ResolvedTheme {
  const systemPrefersDark =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches;
  const resolved = resolveTheme(preference, systemPrefersDark);
  document.cookie = themeCookieString(preference);
  document.documentElement.setAttribute("data-theme", resolved);
  window.dispatchEvent(new Event(THEME_EVENT));
  return resolved;
}

const NEXT_PREFERENCE: Record<ThemePreference, ThemePreference> = {
  system: "light",
  light: "dark",
  dark: "system",
};

export function useTheme(): {
  preference: ThemePreference;
  setPreference: (preference: ThemePreference) => void;
  cyclePreference: () => ThemePreference;
} {
  const preference = React.useSyncExternalStore(
    subscribe,
    readCookiePreference,
    () => "system" as ThemePreference,
  );

  const setPreference = React.useCallback((next: ThemePreference) => {
    applyThemePreference(next);
  }, []);

  const cyclePreference = React.useCallback((): ThemePreference => {
    const next = NEXT_PREFERENCE[readCookiePreference()];
    applyThemePreference(next);
    return next;
  }, []);

  return { preference, setPreference, cyclePreference };
}
