import {
  compareDecimal,
  formatHundredths,
  parseHundredths,
} from "./decimals.js";

/**
 * Deterministic result calculation (P11-04, US-051/US-052, Business Spec
 * §7.3 "Exams & Results").
 *
 * Rules (fixed, documented in the Decisions log):
 *  - a `present` subject contributes its obtained marks and its maximum;
 *  - an `absent` subject contributes 0 obtained and its maximum, and makes
 *    the student fail;
 *  - a `withheld` subject is excluded from both the obtained and the maximum
 *    total, and makes the student fail (a withheld result is never a pass);
 *  - `percentage = obtained / maximum * 100`, rounded **half-up** to 2
 *    decimals using integer (BigInt) arithmetic — no floating point;
 *  - the grade band is the one whose inclusive `[minPercent, maxPercent]`
 *    contains the percentage; a percentage outside every band is reported
 *    as unmatched (`gradeLabel: ""`, `isPass: false`);
 *  - `isPass` = band.isPass AND every subject passed AND none absent or
 *    withheld;
 *  - the same inputs always produce the same output (pure function).
 */

export interface CalcSubject {
  readonly id: string;
  readonly maxMarks: string;
  readonly passMarks: string;
}

export interface CalcMark {
  readonly examSubjectId: string;
  readonly status: "present" | "absent" | "withheld";
  readonly marksObtained: string | null;
}

export interface CalcBand {
  readonly minPercent: string;
  readonly maxPercent: string;
  readonly gradeLabel: string;
  readonly gradePoint: string;
  readonly isPass: boolean;
}

export interface CalcInput {
  readonly subjects: readonly CalcSubject[];
  readonly marks: readonly CalcMark[];
  readonly bands: readonly CalcBand[];
}

export interface CalcResult {
  /** Sum of the marks of present + absent subjects ("0.00" when none). */
  readonly totalMarks: string;
  /** Maximum obtainable over the counted subjects. */
  readonly totalMax: string;
  /** totalMarks / totalMax * 100, half-up to 2 decimals. */
  readonly percentage: string;
  readonly gradeLabel: string;
  readonly gradePoint: string;
  readonly isPass: boolean;
  readonly hasAbsent: boolean;
  readonly hasWithheld: boolean;
  readonly subjectFailure: boolean;
  readonly bandMatched: boolean;
}

/** Integer division with round-half-up on non-negative BigInt values. */
function divideHalfUp(numerator: bigint, denominator: bigint): bigint {
  if (denominator === 0n) return 0n;
  return (numerator * 2n + denominator) / (denominator * 2n);
}

export function calculateResult(input: CalcInput): CalcResult {
  let obtained = 0n;
  let maximum = 0n;
  let hasAbsent = false;
  let hasWithheld = false;
  let subjectFailure = false;

  const markBySubject = new Map(
    input.marks.map((mark) => [mark.examSubjectId, mark]),
  );

  for (const subject of input.subjects) {
    const mark = markBySubject.get(subject.id);
    if (mark === undefined) continue;
    if (mark.status === "withheld") {
      hasWithheld = true;
      continue;
    }
    const max = parseHundredths(subject.maxMarks);
    maximum += max;
    if (mark.status === "absent") {
      hasAbsent = true;
      continue;
    }
    const value = parseHundredths(mark.marksObtained ?? "0");
    obtained += value;
    if (value < parseHundredths(subject.passMarks)) {
      subjectFailure = true;
    }
  }

  const percentageHundredths =
    maximum === 0n ? 0n : divideHalfUp(obtained * 10000n, maximum);
  const percentage = formatHundredths(percentageHundredths);

  const band = input.bands.find(
    (candidate) =>
      compareDecimal(percentage, candidate.minPercent) >= 0 &&
      compareDecimal(percentage, candidate.maxPercent) <= 0,
  );

  const isPass =
    band !== undefined &&
    band.isPass &&
    !hasAbsent &&
    !hasWithheld &&
    !subjectFailure;

  return {
    totalMarks: formatHundredths(obtained),
    totalMax: formatHundredths(maximum),
    percentage,
    gradeLabel: band?.gradeLabel ?? "",
    gradePoint:
      band === undefined
        ? "0.00"
        : formatHundredths(parseHundredths(band.gradePoint)),
    isPass,
    hasAbsent,
    hasWithheld,
    subjectFailure,
    bandMatched: band !== undefined,
  };
}

/**
 * Standard competition ranking (1, 2, 2, 4): ranks sorted by percentage
 * descending; equal percentages share a rank. Input order is irrelevant.
 */
export function assignRanks(percentages: readonly string[]): number[] {
  const sorted = percentages
    .map((percentage, index) => ({ percentage, index }))
    .sort((a, b) => {
      const diff = compareDecimal(b.percentage, a.percentage);
      return diff !== 0 ? diff : a.index - b.index;
    });
  const ranks = new Array<number>(percentages.length).fill(0);
  let previousPercentage: string | null = null;
  let previousRank = 0;
  sorted.forEach((entry, position) => {
    const rank =
      previousPercentage !== null &&
      compareDecimal(entry.percentage, previousPercentage) === 0
        ? previousRank
        : position + 1;
    ranks[entry.index] = rank;
    previousPercentage = entry.percentage;
    previousRank = rank;
  });
  return ranks;
}
