import { describe, expect, it } from "vitest";
import {
  DEFAULT_STUDENT_CODE_FORMAT,
  formatStudentCode,
  isValidStudentCodeFormat,
  schoolYear,
  sequenceWidth,
  studentCodeScope,
} from "./student-code.js";

describe("P8-02: student code format (D-9)", () => {
  it("renders the default YYYY-NNNN format with zero padding", () => {
    expect(formatStudentCode(DEFAULT_STUDENT_CODE_FORMAT, 1, 2026)).toBe(
      "2026-0001",
    );
    expect(formatStudentCode(DEFAULT_STUDENT_CODE_FORMAT, 12345, 2026)).toBe(
      "2026-12345",
    );
  });

  it("supports custom formats, shorter years and other padding widths", () => {
    expect(formatStudentCode("YY/NNNN", 7, 2026)).toBe("26/0007");
    expect(formatStudentCode("STU-NNNNNN", 42, 2026)).toBe("STU-000042");
    expect(formatStudentCode("YYYY.NNN", 9, 2026)).toBe("2026.009");
  });

  it("falls back to the default format for invalid or empty settings", () => {
    expect(formatStudentCode("", 3, 2026)).toBe("2026-0003");
    expect(formatStudentCode("NO-SEQUENCE", 3, 2026)).toBe("2026-0003");
    expect(formatStudentCode("YYYY-N", 3, 2026)).toBe("2026-0003");
  });

  it("validates formats and reports the sequence width", () => {
    expect(isValidStudentCodeFormat("YYYY-NNNN")).toBe(true);
    expect(isValidStudentCodeFormat("YYYY-N")).toBe(false);
    expect(isValidStudentCodeFormat("")).toBe(false);
    expect(sequenceWidth("YYYY-NNNN")).toBe(4);
    expect(sequenceWidth("STU-NNNNNN")).toBe(6);
  });

  it("computes the year in the school timezone and the sequence scope", () => {
    // 2026-12-31 20:00 UTC is already 2027-01-01 in Asia/Dhaka (UTC+6).
    const now = new Date("2026-12-31T20:00:00Z");
    expect(schoolYear(now, "Asia/Dhaka")).toBe(2027);
    expect(schoolYear(now, "UTC")).toBe(2026);
    expect(schoolYear(now, "Not/AZone")).toBe(2026);
    expect(studentCodeScope(2026)).toBe("2026");
  });

  it("rejects a non-positive sequence", () => {
    expect(() => formatStudentCode("YYYY-NNNN", 0, 2026)).toThrow();
  });
});
