import { existsSync } from "node:fs";
import { defineConfig } from "prisma/config";

for (const candidate of [".env", "../.env"]) {
  if (existsSync(candidate)) {
    process.loadEnvFile(candidate);
    break;
  }
}

export default defineConfig({
  schema: "prisma/schema.prisma",
  datasource: {
    url: process.env.MIGRATION_DATABASE_URL ?? "",
  },
});
