import { Test } from "@nestjs/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AppConfigModule } from "./config.module.js";
import {
  APP_CONFIG,
  EnvValidationError,
  type AppConfig,
} from "./env.schema.js";

// P2-01: the global config module exposes the validated, typed APP_CONFIG
// token and fails module construction on invalid configuration.

const REQUIRED_ENV: Record<string, string> = {
  DATABASE_URL: "postgresql://sms_app:dev-pass@localhost:5432/sms_dev",
  SESSION_SECRET: "s".repeat(32),
  OTP_HMAC_SECRET: "o".repeat(32),
  CURSOR_HMAC_SECRET: "c".repeat(32),
  STORAGE_LOCAL_DIR: "/var/lib/sms/storage-private",
};

const originalEnv: Record<string, string | undefined> = {};

function setEnv(values: Record<string, string | undefined>): void {
  for (const [key, value] of Object.entries(values)) {
    if (!(key in originalEnv)) originalEnv[key] = process.env[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

beforeEach(() => {
  setEnv({ ...REQUIRED_ENV, PORT: "4100" });
});

afterEach(() => {
  for (const [key, value] of Object.entries(originalEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
    delete originalEnv[key];
  }
});

describe("P2-01: AppConfigModule", () => {
  it("provides the validated typed configuration through APP_CONFIG", async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppConfigModule],
    }).compile();
    const config = moduleRef.get<AppConfig>(APP_CONFIG);
    expect(config.PORT).toBe(4100);
    expect(config.DATABASE_URL).toBe(REQUIRED_ENV.DATABASE_URL);
    expect(config.STORAGE_DRIVER).toBe("local");
    expect(config.NODE_ENV).not.toBe("");
    await moduleRef.close();
  });

  it("fails construction with EnvValidationError when a required variable is missing", async () => {
    setEnv({ DATABASE_URL: "" });
    await expect(
      Test.createTestingModule({ imports: [AppConfigModule] }).compile(),
    ).rejects.toBeInstanceOf(EnvValidationError);
  });
});
