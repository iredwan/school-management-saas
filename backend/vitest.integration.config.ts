import { defineConfig } from "vitest/config";

// Integration configuration: tests under test/integration/ run against a real
// PostgreSQL database (DATABASE_URL) with all migrations applied. See ADR-012.
export default defineConfig({
  test: {
    include: ["test/**/*.spec.ts", "src/**/*.integration.spec.ts"],
  },
});
