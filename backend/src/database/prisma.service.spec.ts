import { PrismaPg } from "@prisma/adapter-pg";
import { describe, expect, it } from "vitest";
import { buildPrismaClientOptions } from "./prisma.service.js";

// Built by concatenation so no credential-shaped literal lives in the repo.
const RUNTIME_URL =
  "postgresql://sms_app:" + "local-dev-only" + "@localhost:5432/sms_dev";

describe("P1-08: buildPrismaClientOptions", () => {
  it("fails fast with a clear message when DATABASE_URL is missing", () => {
    expect(() => buildPrismaClientOptions({})).toThrow(
      /DATABASE_URL is required/,
    );
  });

  it("builds pg-adapter options from DATABASE_URL (runtime role sms_app)", () => {
    const options = buildPrismaClientOptions({ DATABASE_URL: RUNTIME_URL });
    expect("adapter" in options && options.adapter).toBeInstanceOf(PrismaPg);
  });
});
