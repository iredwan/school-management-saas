import { describe, expect, it } from "vitest";
import { tenantSettings } from "./tenant-context.js";

describe("P1-08: tenantSettings", () => {
  it("maps an empty context to empty strings and platform mode off (fail-closed)", () => {
    expect(tenantSettings({})).toEqual(["", "", "off"]);
  });

  it("carries school id, user id and platform mode", () => {
    expect(
      tenantSettings({
        schoolId: "0190f0e0-0000-7000-8000-000000000001",
        userId: "0190f0e0-0000-7000-8000-000000000002",
        platformMode: true,
      }),
    ).toEqual([
      "0190f0e0-0000-7000-8000-000000000001",
      "0190f0e0-0000-7000-8000-000000000002",
      "on",
    ]);
  });

  it("keeps platform mode off when undefined or false", () => {
    expect(tenantSettings({ platformMode: false })[2]).toBe("off");
    expect(tenantSettings({ userId: "u" })[2]).toBe("off");
  });
});
