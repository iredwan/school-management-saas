import { defineConfig } from "vitest/config";

// Unit tests live under src/ and run without a database (P1-01b: `prisma
// generate` runs via the test/typecheck/build scripts and CI jobs).
// Integration tests live under test/ and run via the dedicated
// `test:integration` script (vitest.integration.config.ts) — they need a
// PostgreSQL database with the migrations applied.
export default defineConfig({
  test: {
    include: ["src/**/*.spec.ts"],
    exclude: ["src/**/*.integration.spec.ts"],
  },
});
