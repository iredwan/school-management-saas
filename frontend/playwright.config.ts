import { defineConfig } from "@playwright/test";

/**
 * Playwright e2e (P4-07+). Runs against a live stack:
 *   docker compose up -d         (postgres + mailpit)
 *   backend on :4000, frontend on :3000 (built + started)
 */
export default defineConfig({
  testDir: "./tests/e2e",
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3000",
    trace: "retain-on-failure",
  },
});
