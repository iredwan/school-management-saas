import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseEnv, type AppConfig } from "./env.schema.js";

/**
 * Minimal valid environment for tests (unit/e2e) — no files, no database.
 * Tests override individual keys with `testConfig({ ... })`.
 */
export const TEST_ENV: Readonly<Record<string, string>> = {
  NODE_ENV: "test",
  DATABASE_URL:
    "postgresql://sms_app:test-url_credentials_482@localhost:5432/sms_test",
  SESSION_SECRET: "t".repeat(32),
  OTP_HMAC_SECRET: "o".repeat(32),
  CURSOR_HMAC_SECRET: "c".repeat(32),
  // P6-02: the local storage driver validates this directory at boot; tests
  // create it in the fixture (a per-machine temp path, never inside a web root).
  STORAGE_LOCAL_DIR: join(tmpdir(), "sms-test-storage-private"),
};

export function testConfig(
  overrides: Readonly<Record<string, string>> = {},
): AppConfig {
  return parseEnv({ ...TEST_ENV, ...overrides } as NodeJS.ProcessEnv);
}
