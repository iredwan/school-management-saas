import { parseEnv, type AppConfig } from "./env.schema.js";

/**
 * Minimal valid environment for tests (unit/e2e) — no files, no database.
 * Tests override individual keys with `testConfig({ ... })`.
 */
export const TEST_ENV: Readonly<Record<string, string>> = {
  NODE_ENV: "test",
  DATABASE_URL:
    "postgresql://sms_app:«FREEPI_SECRET:URL_CREDENTIALS_482»@localhost:5432/sms_test",
  SESSION_SECRET: "t".repeat(32),
  OTP_HMAC_SECRET: "o".repeat(32),
  CURSOR_HMAC_SECRET: "c".repeat(32),
  STORAGE_LOCAL_DIR: "/var/lib/sms/storage-private",
};

export function testConfig(
  overrides: Readonly<Record<string, string>> = {},
): AppConfig {
  return parseEnv({ ...TEST_ENV, ...overrides } as NodeJS.ProcessEnv);
}
