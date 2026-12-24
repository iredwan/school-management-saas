import type {
  AttendanceCounts,
  AttendanceStatus,
  AttendanceSessionStatus,
} from "@sms/contracts";

/**
 * Attendance percentage / summary math (P9-03, US-031, 05_Schema §3.6).
 * Pure and deterministic — no clock, no database, no framework.
 *
 * Policy (D-5 + Business Spec §7.3 "Attendance"):
 * - Attendance percentage = (present + late) / all counted records × 100,
 *   rounded to two decimals (`0` when there are no counted records).
 * - `excused` counts in the denominator as not-attended (it stays visible in
 *   its own count so a report can re-derive any variant).
 * - **Cancelled sessions**: records of a `cancelled` session are part of the
 *   denominator only when the school setting
 *   `cancelled_sessions_count_in_percentage` is `true`; otherwise they are
 *   counted in neither numerator nor denominator.
 * - `sessions` is the number of distinct counted sessions (a session with no
 *   records still counts as a session, so a report can show "3 sessions, 0
 *   records taken").
 */

export interface SummaryRecordLike {
  readonly sessionId: string;
  readonly sessionStatus: AttendanceSessionStatus;
  readonly status: AttendanceStatus;
}

export interface SummaryOptions {
  readonly cancelledSessionsCounted: boolean;
}

export interface SummaryResult extends AttendanceCounts {
  readonly sessions: number;
  readonly percentage: number;
}

export function roundTwoDecimals(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/** Records that count for the policy (cancelled rows may be excluded). */
export function countedRecords<T extends SummaryRecordLike>(
  records: readonly T[],
  options: SummaryOptions,
): T[] {
  if (options.cancelledSessionsCounted) return [...records];
  return records.filter((record) => record.sessionStatus !== "cancelled");
}

/** Percentage of attended (present + late) among the counted records. */
export function attendancePercentage(counts: {
  readonly present: number;
  readonly absent: number;
  readonly late: number;
  readonly excused: number;
}): number {
  const total =
    counts.present + counts.absent + counts.late + counts.excused;
  if (total === 0) return 0;
  return roundTwoDecimals(((counts.present + counts.late) / total) * 100);
}

/**
 * Group records per key (class, student, …) and summarise each group.
 * The order of the result follows the first appearance of each key.
 */
export function summarizeGrouped<T extends SummaryRecordLike>(
  records: readonly T[],
  options: SummaryOptions,
  keyOf: (record: T) => string,
): Map<string, SummaryResult> {
  const groups = new Map<string, T[]>();
  for (const record of records) {
    const key = keyOf(record);
    const list = groups.get(key);
    if (list === undefined) groups.set(key, [record]);
    else list.push(record);
  }
  const result = new Map<string, SummaryResult>();
  for (const [key, group] of groups) {
    result.set(key, summarizeRecords(group, options));
  }
  return result;
}

/**
 * Summarise records (optionally plus the session ids seen, so sessions
 * without records are still counted).
 */
export function summarizeRecords<T extends SummaryRecordLike>(
  records: readonly T[],
  options: SummaryOptions,
  sessionIds: readonly string[] = [],
): SummaryResult {
  const counted = countedRecords(records, options);
  const sessions = new Set<string>(sessionIds);
  for (const record of counted) sessions.add(record.sessionId);

  const counts = { present: 0, absent: 0, late: 0, excused: 0 };
  for (const record of counted) counts[record.status] += 1;

  return {
    sessions: sessions.size,
    ...counts,
    total: counted.length,
    percentage: attendancePercentage(counts),
  };
}
