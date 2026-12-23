import { existsSync } from "node:fs";
import "reflect-metadata";
import { PrismaService, buildPrismaClientOptions } from "../prisma.service.js";
import { assertSeedAllowed, seedDatabase } from "./seed.js";

// Same env-loading candidates as src/main.ts and prisma.config.ts (no dotenv
// package). P2-01 replaces this with the ConfigModule / Zod env schema.
for (const candidate of [".env", "../.env"]) {
  if (existsSync(candidate)) {
    process.loadEnvFile(candidate);
    break;
  }
}

async function main(): Promise<void> {
  // Refuse before touching the database (05_Schema.md §9).
  assertSeedAllowed();

  const service = new PrismaService(buildPrismaClientOptions());
  try {
    const summary = await seedDatabase(service);
    const created =
      summary.usersCreated +
      summary.schoolsCreated +
      summary.settingsCreated +
      summary.membershipsCreated;
    if (created === 0) {
      process.stdout.write(
        "db:seed: already seeded — no changes (idempotent re-run)\n",
      );
    } else {
      process.stdout.write(
        `db:seed: created ${summary.usersCreated} user(s), ${summary.schoolsCreated} school(s), ` +
          `${summary.settingsCreated} settings row(s), ${summary.membershipsCreated} membership(s)\n`,
      );
    }
    process.stdout.write(
      "db:seed: tenants seed-school-a / seed-school-b; super admin super.admin@seed.example.test " +
        "(dev/test identities only — password credentials arrive with P3-03/P3-14)\n",
    );
  } finally {
    await service.$disconnect();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`db:seed failed: ${message}\n`);
  process.exitCode = 1;
});
