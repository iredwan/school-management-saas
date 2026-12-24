import { defineConfig } from "vitest/config";

// Integration configuration: tests under test/integration/ run against a real
// PostgreSQL database (DATABASE_URL) with all migrations applied. See ADR-012.
export default defineConfig({
  test: {
    include: ["test/**/*.spec.ts", "src/**/*.integration.spec.ts"],
    // P5-06: suites share one database (session counts, rate-limit counters and
    // registration timing assertions are database-global), so the files run
    // sequentially — parallel files made the P3 guard/register assertions
    // flaky once more suites were added.
    fileParallelism: false,
  },
});
