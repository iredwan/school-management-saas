import { PrismaPg } from "@prisma/adapter-pg";
import { existsSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { PrismaClient } from "../../generated/prisma/client.js";

for (const candidate of ["../.env", ".env"]) {
  if (existsSync(candidate)) {
    process.loadEnvFile(candidate);
    break;
  }
}

function redact(url: string): string {
  return url.replace(/:\/\/([^:]+):[^@]+@/, "://$1:***@");
}

const DATABASE_URL = process.env.DATABASE_URL ?? "";
const MIGRATION_DATABASE_URL = process.env.MIGRATION_DATABASE_URL ?? "";

function baseClient(connectionString: string, max: number): PrismaClient {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString, max }) });
}

function withTenant(client: PrismaClient, schoolId: number) {
  return client.$extends({
    query: {
      $allModels: {
        $allOperations: async ({ args, query }) => {
          const [, result] = await client.$transaction([
            client.$executeRaw`SELECT set_config('app.current_school_id', ${String(schoolId)}, true)`,
            query(args),
          ]);
          return result;
        },
      },
    },
  });
}

async function rawSetting(client: PrismaClient): Promise<string> {
  const rows = await client.$queryRaw<
    Array<{ setting: string }>
  >`SELECT current_setting('app.current_school_id', true) AS setting`;
  const first = rows[0];
  return first === undefined ? "<no-row>" : first.setting;
}

async function main(): Promise<void> {
  console.log("== setup: two connections ==");
  console.log(
    "MIGRATION_DATABASE_URL (CLI/DDL):",
    redact(MIGRATION_DATABASE_URL),
  );
  console.log("DATABASE_URL (runtime):", redact(DATABASE_URL));

  const migrationClient = baseClient(MIGRATION_DATABASE_URL, 3);
  const runtimeClient = baseClient(DATABASE_URL, 5);
  const ownerUser = await migrationClient.$queryRaw<
    Array<{ who: string }>
  >`SELECT current_user AS who`;
  const appUser = await runtimeClient.$queryRaw<
    Array<{ who: string }>
  >`SELECT current_user AS who`;
  console.log(
    "current_user via migration client:",
    ownerUser[0]?.who,
    "| via runtime client:",
    appUser[0]?.who,
  );
  await migrationClient.$disconnect();

  console.log(
    "\n== proof 2: set_config inside a transaction, no leak after ==",
  );
  const [setResult, inTxSetting] = await runtimeClient.$transaction([
    runtimeClient.$executeRaw`SELECT set_config('app.current_school_id', '42', true)`,
    runtimeClient.$queryRaw<
      Array<{ setting: string }>
    >`SELECT current_setting('app.current_school_id', true) AS setting`,
  ]);
  console.log("set_config count inside tx:", setResult);
  console.log("setting inside tx:", inTxSetting[0]?.setting);
  const afterTxSetting = await rawSetting(runtimeClient);
  console.log(
    "same pool, after tx (must be empty):",
    JSON.stringify(afterTxSetting),
  );

  console.log("\n== proof 3: RLS on spike_items ==");
  const tenant1 = withTenant(runtimeClient, 1);
  const tenant2 = withTenant(runtimeClient, 2);

  const asSchool1 = await tenant1.spikeItem.findMany({
    orderBy: { id: "asc" },
  });
  console.log(
    "school 1 rows:",
    asSchool1.map((row) => `${row.id}:${row.schoolId}:${row.value}`),
  );
  const asSchool2 = await tenant2.spikeItem.findMany({
    orderBy: { id: "asc" },
  });
  console.log(
    "school 2 rows:",
    asSchool2.map((row) => `${row.id}:${row.schoolId}:${row.value}`),
  );

  const crossUpdate = await tenant1.spikeItem.updateMany({
    where: { schoolId: 2 },
    data: { value: "hacked" },
  });
  console.log(
    "school 1 updateMany targeting school 2 rows -> count:",
    crossUpdate.count,
    "(must be 0)",
  );
  const crossDelete = await tenant1.spikeItem.deleteMany({
    where: { schoolId: 2 },
  });
  console.log(
    "school 1 deleteMany targeting school 2 rows -> count:",
    crossDelete.count,
    "(must be 0)",
  );

  const noContextRows = await runtimeClient.spikeItem.findMany();
  console.log(
    "no-context findMany rows:",
    noContextRows.length,
    "(must be 0, fail-closed)",
  );
  const noContextRaw = await rawSetting(runtimeClient);
  console.log("no-context current_setting:", JSON.stringify(noContextRaw));

  try {
    await tenant1.spikeItem.create({
      data: { schoolId: 2, value: "smuggled" },
    });
    console.log("cross-tenant INSERT unexpectedly SUCCEEDED (must not happen)");
  } catch (error) {
    const code = (error as { code?: string }).code;
    console.log(
      "cross-tenant INSERT -> error code:",
      code,
      "| message:",
      (error as Error).message.split("\n")[0],
    );
  }

  const roleRow = await runtimeClient.$queryRaw<
    Array<{ rolsuper: boolean; rolbypassrls: boolean }>
  >`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = 'sms_app'`;
  console.log(
    "sms_app rolsuper:",
    roleRow[0]?.rolsuper,
    "rolbypassrls:",
    roleRow[0]?.rolbypassrls,
    "(both must be false)",
  );

  console.log("\n== proof 4/5: model ops + raw coverage ==");
  const created = await tenant1.spikeItem.create({
    data: { schoolId: 1, value: "via-model" },
  });
  console.log(
    "model create in tenant 1 -> id:",
    created.id,
    "schoolId:",
    created.schoolId,
  );
  const modelCount = await tenant1.spikeItem.count();
  console.log("model count in tenant 1:", modelCount);

  const wrappedRaw = await tenant1.$queryRaw<
    Array<{ setting: string }>
  >`SELECT current_setting('app.current_school_id', true) AS setting`;
  console.log(
    "wrapped-client $queryRaw setting:",
    JSON.stringify(wrappedRaw[0]?.setting),
    "(if NOT '1', $allOperations does not cover raw -> tenantTransaction wrapper needed)",
  );
  const unwrappedRawCount = await runtimeClient.$queryRaw<
    Array<{ count: bigint }>
  >`SELECT count(*)::bigint AS count FROM spike_items`;
  console.log(
    "unwrapped raw count over table:",
    unwrappedRawCount[0]?.count.toString(),
    "(0 = fail-closed for raw too)",
  );

  console.log(
    "\n== proof 5b: tenantTransaction wrapper (interactive) covers raw ==",
  );
  await runtimeClient.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.current_school_id', '1', true)`;
    const txSetting = await tx.$queryRaw<
      Array<{ setting: string }>
    >`SELECT current_setting('app.current_school_id', true) AS setting`;
    const txCount = await tx.$queryRaw<
      Array<{ count: bigint }>
    >`SELECT count(*)::bigint AS count FROM spike_items`;
    console.log(
      "inside tenantTransaction: setting =",
      txSetting[0]?.setting,
      "| tenant-1 row count =",
      txCount[0]?.count.toString(),
    );
  });
  console.log(
    "after tenantTransaction, setting (same pool):",
    JSON.stringify(await rawSetting(runtimeClient)),
  );

  console.log("\n== proof 6: 50 concurrent calls, 10 tenants, pool max 5 ==");
  const parallelResults = await Promise.all(
    Array.from({ length: 50 }, (_, index) => {
      const schoolId = (index % 10) + 1;
      return (async () => {
        const tenant = withTenant(runtimeClient, schoolId);
        const rows = await tenant.spikeItem.findMany();
        const ids = rows.map((row) => row.schoolId);
        const foreign = ids.filter((id) => id !== schoolId).length;
        return {
          schoolId,
          rows: rows.length,
          foreign,
          ok: foreign === 0 && ids.every((id) => id === schoolId),
        };
      })();
    }),
  );
  const okCount = parallelResults.filter((result) => result.ok).length;
  console.log(
    "parallel calls: 50 | ok (own tenant only):",
    okCount,
    "| failed:",
    50 - okCount,
  );
  console.log(
    "rows seen per school:",
    JSON.stringify(
      parallelResults.reduce<Record<string, number[]>>((acc, result) => {
        (acc[result.schoolId] ??= []).push(result.rows);
        return acc;
      }, {}),
    ),
  );

  console.log("\n== proof 7: 1000 simple calls, array-form vs interactive ==");
  const arrayFormStart = performance.now();
  for (let index = 0; index < 1000; index++) {
    const schoolId = (index % 10) + 1;
    const tenant = withTenant(runtimeClient, schoolId);
    await tenant.spikeItem.findMany();
  }
  const arrayFormMs = Math.round(performance.now() - arrayFormStart);
  console.log(
    "array-form $transaction([setConfig, query]) x1000:",
    arrayFormMs,
    "ms",
  );

  const interactiveStart = performance.now();
  for (let index = 0; index < 1000; index++) {
    const schoolId = (index % 10) + 1;
    await runtimeClient.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.current_school_id', ${String(schoolId)}, true)`;
      return tx.spikeItem.findMany();
    });
  }
  const interactiveMs = Math.round(performance.now() - interactiveStart);
  console.log(
    "interactive $transaction(async tx => ...) x1000:",
    interactiveMs,
    "ms",
  );

  console.log("\n== cleanup note ==");
  const leftover = await runtimeClient.$queryRaw<
    Array<{ exists: boolean }>
  >`SELECT to_regclass('spike_items') IS NOT NULL AS exists`;
  console.log(
    "spike_items still present before psql cleanup:",
    leftover[0]?.exists,
  );

  await runtimeClient.$disconnect();
}

void main().catch((error) => {
  console.error("SPIKE FAILED:", error);
  process.exit(1);
});
