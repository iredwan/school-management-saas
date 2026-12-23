/**
 * Theme preference helpers (03_UI_Spec.md §2).
 *
 * Preference lives in the non-sensitive `sms_theme` cookie (SameSite=Lax,
 * 1 year) so the server renders the correct `data-theme` with no flash.
 * `system` is resolved by `frontend/public/theme-init.js` before hydration
 * (prefers-color-scheme); the server falls back to the `system` attribute.
 */

export const THEME_COOKIE = "sms_theme";
export const THEME_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 365;

export type ThemePreference = "system" | "light" | "dark";
export type ResolvedTheme = "light" | "dark";

export function parseThemePreference(
  value: string | null | undefined,
): ThemePreference {
  return value === "light" || value === "dark" || value === "system"
    ? value
    : "system";
}

export function resolveTheme(
  preference: ThemePreference,
  systemPrefersDark: boolean,
): ResolvedTheme {
  if (preference === "system") {
    return systemPrefersDark ? "dark" : "light";
  }
  return preference;
}

export function themeCookieString(preference: ThemePreference): string {
  return `${THEME_COOKIE}=${preference}; Path=/; Max-Age=${THEME_COOKIE_MAX_AGE_SECONDS}; SameSite=Lax`;
}
