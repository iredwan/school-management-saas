import axe from "axe-core";
import { expect } from "vitest";

/**
 * Runs axe-core against a rendered container in jsdom.
 * Colour contrast is verified separately by `tokens.contrast.test.ts`
 * (jsdom has no layout/canvas, so the rule cannot run here).
 */
export async function expectNoAxeViolations(
  container: HTMLElement,
): Promise<void> {
  const results = await axe.run(container, {
    rules: {
      "color-contrast": { enabled: false },
    },
  });
  const serious = results.violations.filter(
    (violation) =>
      violation.impact === "serious" || violation.impact === "critical",
  );
  expect(
    serious.map((violation) => ({
      id: violation.id,
      help: violation.help,
      nodes: violation.nodes.map((node) => node.html),
    })),
  ).toEqual([]);
}
