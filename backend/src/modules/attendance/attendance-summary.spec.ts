import { describe, expect, it } from "vitest";
import {
  attendancePercentage,
  countedRecords,
  roundTwoDecimals,
  summarizeGrouped,
  summarizeRecords,
  type SummaryRecordLike,
} from "./attendance-summary.js";

// P9-03: deterministic unit tests of the attendance summary / percentage
// service — including the cancelled-session policy from the school settings
// (05_Schema §3.6, Business Spec §7.3 "Attendance", US-031).

function record(
  sessionId: string,
  status: SummaryRecordLike["status"],
  sessionStatus: SummaryRecordLike["sessionStatus"] = "finalized",
): SummaryRecordLike {
  return { sessionId, status, sessionStatus };
}

describe("P9-03: attendance percentage", () => {
  it("computes (present + late) / all counted records, rounded to 2 decimals", () => {
    expect(
      attendancePercentage({ present: 1, absent: 1, late: 0, excused: 0 }),
    ).toBe(50);
    expect(
      attendancePercentage({ present: 2, absent: 1, late: 1, excused: 0 }),
    ).toBe(75);
    // excused stays in the denominator as not-attended
    expect(
      attendancePercentage({ present: 1, absent: 1, late: 0, excused: 2 }),
    ).toBe(25);
    // repeating value rounds deterministically
    expect(
      attendancePercentage({ present: 2, absent: 0, late: 0, excused: 1 }),
    ).toBe(66.67);
  });

  it("returns 0 when there are no counted records", () => {
    expect(
      attendancePercentage({ present: 0, absent: 0, late: 0, excused: 0 }),
    ).toBe(0);
  });

  it("rounds half away from zero at two decimals", () => {
    expect(roundTwoDecimals(66.666666)).toBe(66.67);
    expect(roundTwoDecimals(33.333333)).toBe(33.33);
    expect(roundTwoDecimals(99.999)).toBe(100);
    expect(roundTwoDecimals(0)).toBe(0);
  });
});

describe("P9-03: cancelled-session policy", () => {
  const records = [
    record("s1", "present", "finalized"),
    record("s1", "absent", "finalized"),
    record("s2", "present", "cancelled"),
    record("s2", "present", "cancelled"),
  ];

  it("excludes cancelled sessions when the school setting is off", () => {
    const options = { cancelledSessionsCounted: false };
    expect(countedRecords(records, options)).toHaveLength(2);
    const summary = summarizeRecords(records, options);
    expect(summary).toEqual({
      sessions: 1,
      present: 1,
      absent: 1,
      late: 0,
      excused: 0,
      total: 2,
      percentage: 50,
    });
  });

  it("includes cancelled sessions in the denominator when the setting is on", () => {
    const summary = summarizeRecords(records, {
      cancelledSessionsCounted: true,
    });
    expect(summary).toEqual({
      sessions: 2,
      present: 3,
      absent: 1,
      late: 0,
      excused: 0,
      total: 4,
      percentage: 75,
    });
  });
});

describe("P9-03: deterministic summaries", () => {
  it("is deterministic regardless of the input order of statuses", () => {
    const options = { cancelledSessionsCounted: false };
    const a = [
      record("s1", "present"),
      record("s1", "absent"),
      record("s1", "late"),
      record("s1", "excused"),
    ];
    const reversed = [...a].reverse();
    expect(summarizeRecords(a, options)).toEqual(
      summarizeRecords(reversed, options),
    );
    expect(summarizeRecords(a, options).percentage).toBe(50);
  });

  it("counts sessions that have no records yet", () => {
    const summary = summarizeRecords(
      [record("s1", "present")],
      { cancelledSessionsCounted: false },
      ["s1", "s2"],
    );
    expect(summary.sessions).toBe(2);
    expect(summary.total).toBe(1);
    expect(summary.percentage).toBe(100);
  });

  it("groups by an arbitrary key (class / student) preserving first-seen order", () => {
    const rows = [
      { ...record("s1", "present"), studentId: "b" },
      { ...record("s1", "absent"), studentId: "a" },
      { ...record("s2", "present"), studentId: "b" },
    ];
    const grouped = summarizeGrouped(
      rows,
      { cancelledSessionsCounted: false },
      (row) => row.studentId,
    );
    expect([...grouped.keys()]).toEqual(["b", "a"]);
    expect(grouped.get("b")).toEqual({
      sessions: 2,
      present: 2,
      absent: 0,
      late: 0,
      excused: 0,
      total: 2,
      percentage: 100,
    });
    expect(grouped.get("a")?.percentage).toBe(0);
  });

  it("returns an empty map when there are no records", () => {
    expect(
      summarizeGrouped([], { cancelledSessionsCounted: false }, () => "x").size,
    ).toBe(0);
  });
});
