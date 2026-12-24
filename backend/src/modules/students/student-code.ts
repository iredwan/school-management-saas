/**
 * Student code formatting (P8-02, D-9): the school configures
 * `school_settings.student_code_format` (default `YYYY-NNNN`).
 *
 * Supported tokens:
 *   YYYY  — 4-digit year in the school's timezone (e.g. 2026)
 *   YY    — 2-digit year (e.g. 26)
 *   NNN…  — a run of two or more `N` is the zero-padded sequence number;
 *           the run length is the padding width (NNNN → 0001)
 * Every other character is kept literally (`-`, `/`, `.`, letters, …).
 */

export const DEFAULT_STUDENT_CODE_FORMAT = "YYYY-NNNN";

/** Length of the sequence token run, or 0 when the format has none. */
export function sequenceWidth(format: string): number {
  const match = /N{2,}/.exec(format);
  return match === null ? 0 : match[0].length;
}

/** True when the format can be rendered (has a sequence placeholder). */
export function isValidStudentCodeFormat(format: string): boolean {
  const trimmed = format.trim();
  if (trimmed.length === 0 || trimmed.length > 40) return false;
  return sequenceWidth(trimmed) > 0;
}

function padStart(value: string, width: number): string {
  return value.length >= width
    ? value
    : "0".repeat(width - value.length) + value;
}

/** Renders a student code from the format, sequence and year. */
export function formatStudentCode(
  format: string,
  sequence: number,
  year: number,
): string {
  if (!Number.isInteger(sequence) || sequence < 1) {
    throw new Error("sequence must be a positive integer");
  }
  const safeFormat = isValidStudentCodeFormat(format)
    ? format.trim()
    : DEFAULT_STUDENT_CODE_FORMAT;
  const yearText = String(year);
  return safeFormat
    .replace(/YYYY/g, yearText)
    .replace(/YY/g, yearText.slice(-2))
    .replace(/N{2,}/, (token) => padStart(String(sequence), token.length));
}

/** Calendar year at a school timezone (business dates follow the school). */
export function schoolYear(now: Date, timeZone: string): number {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
    }).formatToParts(now);
    const year = Number(parts.find((part) => part.type === "year")?.value);
    if (Number.isInteger(year) && year > 0) return year;
  } catch {
    // Unknown timezone: fall back to the UTC year.
  }
  return now.getUTCFullYear();
}

/** Sequence scope: the year, so the counter restarts each academic year. */
export function studentCodeScope(year: number): string {
  return String(year);
}
