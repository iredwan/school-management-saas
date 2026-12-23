import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import {
  THEME_COOKIE,
  parseThemePreference,
  resolveTheme,
  themeCookieString,
} from "../../src/lib/theme";

describe("theme preference helpers", () => {
  it("defaults unknown or missing values to system", () => {
    expect(parseThemePreference(undefined)).toBe("system");
    expect(parseThemePreference(null)).toBe("system");
    expect(parseThemePreference("")).toBe("system");
    expect(parseThemePreference("neon")).toBe("system");
    expect(parseThemePreference("light")).toBe("light");
    expect(parseThemePreference("dark")).toBe("dark");
    expect(parseThemePreference("system")).toBe("system");
  });

  it("resolves system from prefers-color-scheme", () => {
    expect(resolveTheme("system", false)).toBe("light");
    expect(resolveTheme("system", true)).toBe("dark");
    expect(resolveTheme("light", true)).toBe("light");
    expect(resolveTheme("dark", false)).toBe("dark");
  });

  it("builds a non-sensitive 1-year SameSite=Lax cookie", () => {
    const cookie = themeCookieString("dark");
    expect(cookie).toBe(
      `${THEME_COOKIE}=dark; Path=/; Max-Age=31536000; SameSite=Lax`,
    );
  });
});

describe("theme-init.js (pre-hydration, no-flash)", () => {
  const script = readFileSync(
    resolve(process.cwd(), "public/theme-init.js"),
    "utf8",
  );

  function run(cookie: string, systemPrefersDark: boolean): string | undefined {
    let applied: string | undefined;
    const sandbox = {
      document: {
        cookie,
        documentElement: {
          setAttribute(name: string, value: string) {
            if (name === "data-theme") applied = value;
          },
        },
      },
      window: {
        matchMedia(query: string) {
          return {
            matches: query.includes("dark") ? systemPrefersDark : false,
          };
        },
      },
    };
    vm.runInNewContext(script, sandbox);
    return applied;
  }

  it("resolves system preference from the media query", () => {
    expect(run("", false)).toBe("light");
    expect(run("", true)).toBe("dark");
    expect(run("sms_theme=system", true)).toBe("dark");
    expect(run("sms_theme=system", false)).toBe("light");
  });

  it("honours an explicit light/dark cookie regardless of system", () => {
    expect(run("sms_theme=light", true)).toBe("light");
    expect(run("sms_theme=dark", false)).toBe("dark");
    expect(run("foo=bar; sms_theme=dark; baz=1", false)).toBe("dark");
  });

  it("does not throw when the environment is incomplete", () => {
    expect(() => vm.runInNewContext(script, {})).not.toThrow();
  });
});
