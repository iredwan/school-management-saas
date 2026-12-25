/**
 * Exact 2-decimal string helpers for reports (P13-01). Money and percentage
 * values are decimal strings; arithmetic happens in integer hundredths with
 * BigInt — never floating point (TRD §3.5).
 */

export function parseHundredths(value: string): bigint {
  const trimmed = value.trim();
  const match = /^(-?)(\d{1,12})(?:\.(\d{1,2}))?$/.exec(trimmed);
  if (match === null) {
    throw new Error(`Invalid decimal string: ${value}`);
  }
  const sign = match[1] === "-" ? -1n : 1n;
  const whole = BigInt(match[2] ?? "0");
  const fraction = (match[3] ?? "").padEnd(2, "0");
  return sign * (whole * 100n + BigInt(fraction === "" ? "0" : fraction));
}

export function formatHundredths(value: bigint): string {
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const whole = abs / 100n;
  const fraction = (abs % 100n).toString().padStart(2, "0");
  return `${negative ? "-" : ""}${whole.toString()}.${fraction}`;
}

export function sumDecimalStrings(values: readonly string[]): string {
  let total = 0n;
  for (const value of values) total += parseHundredths(value);
  return formatHundredths(total);
}

/** Mean of 2-decimal strings, rounded half-up to 2 decimals (0.00 when empty). */
export function averageDecimalStrings(values: readonly string[]): string {
  if (values.length === 0) return "0.00";
  let total = 0n;
  for (const value of values) total += parseHundredths(value);
  const count = BigInt(values.length);
  const rounded = (total * 2n + count) / (2n * count);
  return formatHundredths(rounded);
}
