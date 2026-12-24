/**
 * Exact decimal helpers for marks, percentages and grade points (P11).
 * Values travel as decimal strings (TRD §3.5) and are compared/added as
 * integer hundredths via BigInt — never as floating point numbers.
 */

export function parseHundredths(value: string): bigint {
  const trimmed = value.trim();
  const match = /^(\d{1,6})(?:\.(\d{1,2}))?$/.exec(trimmed);
  if (match === null) {
    throw new Error(`Invalid decimal string: ${value}`);
  }
  const whole = BigInt(match[1] ?? "0");
  const fraction = (match[2] ?? "").padEnd(2, "0");
  return whole * 100n + BigInt(fraction === "" ? "0" : fraction);
}

export function formatHundredths(hundredths: bigint): string {
  const negative = hundredths < 0n;
  const abs = negative ? -hundredths : hundredths;
  const whole = abs / 100n;
  const fraction = (abs % 100n).toString().padStart(2, "0");
  return `${negative ? "-" : ""}${whole.toString()}.${fraction}`;
}

/** Normalises a decimal string to exactly 2 decimal places (`"80"` → `"80.00"`). */
export function normalizeDecimal(value: string): string {
  return formatHundredths(parseHundredths(value));
}

export function compareDecimal(a: string, b: string): number {
  const diff = parseHundredths(a) - parseHundredths(b);
  return diff === 0n ? 0 : diff > 0n ? 1 : -1;
}
