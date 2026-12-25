/**
 * CSV serialisation for report exports (P13-02, US-063, S-11, Business
 * Spec §7.3 "Reports"). Pure module: no framework, no database, no clock.
 *
 * Rules:
 * - UTF-8 BOM prefix so Excel renders Bangla text correctly.
 * - Formula-injection neutralisation: a cell whose value starts with `=`,
 *   `+`, `-`, `@`, TAB or CR gets a leading apostrophe (`'`). The prefix is
 *   applied before quoting so the spreadsheet stores it as literal text.
 * - Locale-neutral values: callers pass ISO 8601 dates and plain decimal
 *   strings (`1250.00`), never locale-formatted numbers.
 * - RFC 4180 quoting for cells containing a comma, quote or line break.
 * - Streaming: rows are emitted chunk by chunk through an async generator so
 *   large exports never need one giant string in memory.
 */

export const CSV_BOM = "\uFEFF";

/** Characters that make a spreadsheet treat the cell as a formula. */
const FORMULA_PREFIX = /^[=+\-@\t\r]/;

/** Adds the anti-formula apostrophe when the value could be a formula. */
export function neutralizeFormula(value: string): string {
  return FORMULA_PREFIX.test(value) ? `'${value}` : value;
}

/** Serialises one cell (formula neutralisation + RFC 4180 quoting). */
export function csvCell(
  value: string | number | boolean | null | undefined,
): string {
  if (value === null || value === undefined) return "";
  const text = typeof value === "string" ? value : String(value);
  const safe = neutralizeFormula(text);
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

/** One CSV record terminated with CRLF (RFC 4180). */
export function csvRow(
  values: ReadonlyArray<string | number | boolean | null | undefined>,
): string {
  return `${values.map(csvCell).join(",")}\r\n`;
}

/**
 * Streams the BOM, header row and data rows as UTF-8 buffers. Each chunk is
 * one row, which keeps memory flat while the storage driver writes to disk.
 */
export async function* csvChunks(
  header: readonly string[],
  rows: AsyncIterable<readonly string[]> | Iterable<readonly string[]>,
): AsyncGenerator<Buffer> {
  yield Buffer.from(`${CSV_BOM}${csvRow(header)}`, "utf8");
  for await (const row of rows) {
    yield Buffer.from(csvRow(row), "utf8");
  }
}
