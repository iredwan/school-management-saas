import { describe, expect, it } from "vitest";
import { buildAuditSummary, extractAuditTargetId } from "./audit-summary.js";

describe("P2-09: PII-free audit summary", () => {
  const sensitive = {
    name: "Rahim Uddin",
    email: "rahim@example.test",
    phone: "01700000000",
    password: "test-secret-502",
    otp: "test-secret-503",
    token: "test-secret-504",
    nested: { secret: "test-secret-505" },
  };

  it("records field names only — never any values", () => {
    const summary = buildAuditSummary({
      body: sensitive,
      params: { id: "test-secret-506", schoolId: "nope" },
      query: { search: "test-secret-507" },
    });
    expect(summary).toEqual({
      fields: ["email", "name", "nested", "otp", "password", "phone", "token"],
      paramNames: ["id", "schoolId"],
      queryNames: ["search"],
    });
    const serialized = JSON.stringify(summary);
    for (const value of [
      "Rahim Uddin",
      "rahim@example.test",
      "01700000000",
      "test-secret-502",
      "test-secret-503",
      "test-secret-504",
      "test-secret-505",
      "test-secret-506",
      "test-secret-507",
    ]) {
      expect(serialized).not.toContain(value);
    }
  });

  it("handles missing or non-object input safely", () => {
    expect(buildAuditSummary({})).toEqual({ fields: [] });
    expect(buildAuditSummary({ body: "raw string" })).toEqual({ fields: [] });
    expect(buildAuditSummary({ body: [1, 2, 3] })).toEqual({ fields: [] });
    expect(buildAuditSummary({ body: null })).toEqual({ fields: [] });
  });

  it("extracts the target id from the result, falling back to the route param", () => {
    const uuid = "11111111-1111-7111-8111-111111111111";
    expect(extractAuditTargetId({ id: uuid }, { id: "param-id" })).toBe(uuid);
    expect(extractAuditTargetId({ id: 42 }, undefined)).toBe("42");
    expect(extractAuditTargetId({ ok: true }, { id: uuid })).toBe(uuid);
    expect(extractAuditTargetId({ ok: true }, {})).toBeUndefined();
    expect(extractAuditTargetId(null, undefined)).toBeUndefined();
    expect(extractAuditTargetId({ id: "x".repeat(100) }, {})).toBeUndefined();
  });
});
