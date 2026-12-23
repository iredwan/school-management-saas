import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * P4-01 — WCAG 2.2 AA contrast guard for the design tokens
 * (03_UI_Spec.md §1). Parses the real stylesheet so a token edit cannot
 * silently drop below the documented ratios.
 */

const css = readFileSync(
  resolve(process.cwd(), "src/styles/tokens.css"),
  "utf8",
);

function extractTokens(selectorPattern: RegExp): Record<string, string> {
  const match = selectorPattern.exec(css);
  if (!match) {
    throw new Error(`Token block not found: ${selectorPattern}`);
  }
  const open = css.indexOf("{", match.index + match[0].length - 1);
  let depth = 0;
  let end = open;
  for (let i = open; i < css.length; i += 1) {
    if (css[i] === "{") depth += 1;
    else if (css[i] === "}") {
      depth -= 1;
      if (depth === 0) {
        end = i;
        break;
      }
    }
  }
  const body = css.slice(open + 1, end);
  const tokens: { [name: string]: string } = {};
  for (const entry of body.matchAll(/--([a-z0-9-]+)\s*:\s*([^;]+);/g)) {
    const name = entry[1];
    const value = entry[2];
    if (name && value) tokens[name] = value.trim();
  }
  return tokens;
}

const light = extractTokens(/:root,\s*\[data-theme="light"\]\s*\{/);
const dark = extractTokens(/\n\[data-theme="dark"\]\s*\{/);

function channel(hex: string, offset: number): number {
  return Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((offset) => {
    const value = channel(hex, offset);
    return value <= 0.03928
      ? value / 12.92
      : Math.pow((value + 0.055) / 1.055, 2.4);
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(foreground: string, background: string): number {
  const a = relativeLuminance(foreground);
  const b = relativeLuminance(background);
  const [lighter, darker] = a >= b ? [a, b] : [b, a];
  return (lighter + 0.05) / (darker + 0.05);
}

const TEXT_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ["text", "bg"],
  ["text", "surface"],
  ["text", "surface-2"],
  ["text-muted", "bg"],
  ["text-muted", "surface-2"],
  ["text-subtle", "bg"],
  ["text-subtle", "surface-2"],
  ["on-primary", "primary"],
  ["on-primary", "primary-hover"],
  ["primary", "primary-subtle"],
  ["success", "bg"],
  ["success", "success-subtle"],
  ["warning", "bg"],
  ["warning", "warning-subtle"],
  ["danger", "bg"],
  ["danger", "danger-subtle"],
  ["info", "bg"],
  ["info", "info-subtle"],
  ["primary", "bg"],
  ["focus", "bg"],
];

const NON_TEXT_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ["border-strong", "bg"],
  ["border-strong", "surface-2"],
];

describe.each([
  ["light", light],
  ["dark", dark],
] as const)("%s theme tokens", (themeName, tokens) => {
  it("defines every semantic colour token as a hex value", () => {
    const required = [
      "bg",
      "surface",
      "surface-2",
      "border",
      "border-strong",
      "text",
      "text-muted",
      "text-subtle",
      "primary",
      "primary-hover",
      "primary-subtle",
      "on-primary",
      "success",
      "success-subtle",
      "warning",
      "warning-subtle",
      "danger",
      "danger-subtle",
      "info",
      "info-subtle",
      "focus",
    ];
    for (const name of required) {
      expect(tokens[name], `${themeName} --${name}`).toMatch(/^#[0-9a-f]{6}$/);
    }
  });

  it("keeps every documented text pair at WCAG AA (>= 4.5:1)", () => {
    for (const [fg, bg] of TEXT_PAIRS) {
      const foreground = tokens[fg];
      const background = tokens[bg];
      expect(foreground, `--${fg}`).toBeDefined();
      expect(background, `--${bg}`).toBeDefined();
      const ratio = contrastRatio(foreground!, background!);
      expect(
        ratio,
        `${themeName}: --${fg} on --${bg} = ${ratio.toFixed(2)}`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("keeps non-text UI borders at >= 3:1", () => {
    for (const [fg, bg] of NON_TEXT_PAIRS) {
      const ratio = contrastRatio(tokens[fg]!, tokens[bg]!);
      expect(
        ratio,
        `${themeName}: --${fg} on --${bg} = ${ratio.toFixed(2)}`,
      ).toBeGreaterThanOrEqual(3);
    }
  });
});

describe("spec palette and scaling tokens", () => {
  it("matches the documented light/dark primaries", () => {
    expect(light.primary).toBe("#1d4ed8");
    expect(light.bg).toBe("#ffffff");
    expect(light.text).toBe("#0f172a");
    expect(dark.primary).toBe("#60a5fa");
    expect(dark.bg).toBe("#0b1220");
    expect(dark.text).toBe("#e5eaf3");
  });

  it("scales line-height by 1.15 for Bengali", () => {
    expect(css).toMatch(
      /:root\[lang="bn"\][\s\S]*?--line-height-scale:\s*1\.15;/,
    );
  });

  it("exposes the z-index and motion scale", () => {
    for (const name of [
      "z-sticky",
      "z-dropdown",
      "z-overlay",
      "z-dialog",
      "z-toast",
      "duration-fast",
      "duration-open",
      "ease-standard",
    ]) {
      expect(light[name], `--${name}`).toBeDefined();
    }
  });
});
