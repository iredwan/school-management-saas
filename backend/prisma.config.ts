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
    // CLI/DDL connection (sms_owner). The runtime connection (sms_app) is the
    // PrismaPg adapter's DATABASE_URL, configured in the PrismaClient factory (P1-08).
    url: process.env.MIGRATION_DATABASE_URL ?? "",
    ...(process.env.SHADOW_DATABASE_URL
      ? { shadowDatabaseUrl: process.env.SHADOW_DATABASE_URL }
      : {}),
  },
});
