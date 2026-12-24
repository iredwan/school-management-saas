import { readFileSync as fs2 } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

describe("P10-07: printable receipt stylesheet", () => {
  const tokens = fs2(resolve(process.cwd(), "src/styles/tokens.css"), "utf8");

  it("keeps the @media print block stable (light theme, hidden chrome)", () => {
    const start = tokens.indexOf("@media print");
    expect(start).toBeGreaterThan(-1);
    const printBlock = tokens.slice(start).trimEnd();
    expect(printBlock).toMatchSnapshot();
    expect(printBlock).toContain("color-scheme: light");
    expect(printBlock).toContain("--text: #000000");
  });
});
