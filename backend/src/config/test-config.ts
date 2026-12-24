import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseEnv, type AppConfig } from "./env.schema.js";

/**
 * Private storage directory for tests (P6-02): a per-machine temp path, never
 * inside a web root. `LocalStorageDriver` validates `STORAGE_LOCAL_DIR` at
 * boot and refuses to start when the directory is missing, so it is created
 * here — every spec that imports this module (directly or through the
 * fixture) and boots `AppModule` then has a ready storage root.
 */
export const TEST_STORAGE_DIR = join(tmpdir(), "sms-test-storage-private");
mkdirSync(TEST_STORAGE_DIR, { recursive: true });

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
  STORAGE_LOCAL_DIR: TEST_STORAGE_DIR,
};

export function testConfig(
  overrides: Readonly<Record<string, string>> = {},
): AppConfig {
  return parseEnv({ ...TEST_ENV, ...overrides } as NodeJS.ProcessEnv);
}
