import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";

/**
 * P15-03: runs axe-core on the current page and fails on any serious or
 * critical accessibility violation (UI Spec §8 — zero serious/critical
 * violations in the Playwright smoke run).
 */
export async function expectNoSeriousA11y(
  page: Page,
  label: string,
): Promise<void> {
  // Let client-side data/render settle before scanning.
  await page.waitForLoadState("networkidle").catch(() => undefined);
  // @axe-core/playwright bundles its own playwright-core types; the page
  // instance is compatible at runtime, so bridge the duplicate declaration.
  const axePage = page as unknown as ConstructorParameters<
    typeof AxeBuilder
  >[0]["page"];
  const results = await new AxeBuilder({ page: axePage })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  const violations = results.violations.filter(
    (violation) =>
      violation.impact === "serious" || violation.impact === "critical",
  );
  const summary = violations.map(
    (violation) =>
      `${violation.id} (${violation.impact}): ${violation.help} → ${violation.nodes
        .slice(0, 3)
        .map((node) => node.target.join(" "))
        .join(", ")}`,
  );
  expect(summary, `${label} a11y violations`).toEqual([]);
}
