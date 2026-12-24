import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  assignRanks,
  calculateResult,
  type CalcBand,
  type CalcInput,
  type CalcResult,
} from "./result-calculator.js";

// P11-04 golden-file tests: the result calculation is deterministic — the
// same inputs always produce the exact values recorded in the golden file.

interface GoldenCase {
  readonly name: string;
  readonly subjects: CalcInput["subjects"];
  readonly marks: CalcInput["marks"];
  readonly bands?: readonly CalcBand[];
  readonly expected: CalcResult;
}

interface GoldenFile {
  readonly bands: readonly CalcBand[];
  readonly cases: readonly GoldenCase[];
  readonly ranks: readonly {
    readonly name: string;
    readonly percentages: readonly string[];
    readonly expected: readonly number[];
  }[];
}

const here = dirname(fileURLToPath(import.meta.url));
const golden = JSON.parse(
  readFileSync(
    resolve(here, "__fixtures__/result-calculation.golden.json"),
    "utf8",
  ),
) as GoldenFile;

describe("P11-04: result calculation (golden file)", () => {
  for (const testCase of golden.cases) {
    it(testCase.name, () => {
      const result = calculateResult({
        subjects: testCase.subjects,
        marks: testCase.marks,
        bands: testCase.bands ?? golden.bands,
      });
      expect(result).toEqual(testCase.expected);

      // Determinism: re-running with a shuffled mark order gives the same answer.
      const shuffled = calculateResult({
        subjects: testCase.subjects,
        marks: [...testCase.marks].reverse(),
        bands: testCase.bands ?? golden.bands,
      });
      expect(shuffled).toEqual(result);
    });
  }

  for (const rankCase of golden.ranks) {
    it(`ranks — ${rankCase.name}`, () => {
      expect(assignRanks(rankCase.percentages)).toEqual(rankCase.expected);
    });
  }
});
