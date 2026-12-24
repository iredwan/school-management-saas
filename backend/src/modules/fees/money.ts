/**
 * Exact decimal-money helpers (P10, TRD §3.5): money travels as decimal
 * strings and is never converted to a floating point number for arithmetic.
 * Amounts are computed in integer cents using BigInt.
 */

export function parseMoney(value: string): bigint {
  const trimmed = value.trim();
  const match = /^(\d{1,10})(?:\.(\d{1,2}))?$/.exec(trimmed);
  if (match === null) {
    throw new Error(`Invalid money string: ${value}`);
  }
  const whole = BigInt(match[1] ?? "0");
  const fraction = (match[2] ?? "").padEnd(2, "0");
  return whole * 100n + BigInt(fraction === "" ? "0" : fraction);
}

export function formatMoney(cents: bigint): string {
  const negative = cents < 0n;
  const abs = negative ? -cents : cents;
  const whole = abs / 100n;
  const fraction = (abs % 100n).toString().padStart(2, "0");
  return `${negative ? "-" : ""}${whole.toString()}.${fraction}`;
}

export function normalizeMoney(value: string): string {
  return formatMoney(parseMoney(value));
}

export function moneyMultiply(value: string, times: number): string {
  return formatMoney(parseMoney(value) * BigInt(times));
}
