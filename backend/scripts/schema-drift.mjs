#!/usr/bin/env node
// P1-09 — schema drift gate (05_Schema.md §7, TRD §10).
//
// Applies every migration to an empty throwaway database and compares the
// resulting catalog with a second throwaway database built from
// schema.prisma alone (prisma migrate diff --from-empty --to-schema):
//
//   1. Prisma-modeled objects (tables, columns, enums, FKs, plain indexes):
//      `prisma migrate diff` between the migrated database and schema.prisma
//      must be empty. Any diff may only mention objects in the allow-list.
//   2. Custom objects Prisma cannot express (extensions, the `app` schema,
//      functions, partial/expression indexes, CHECK/EXCLUDE constraints,
//      triggers, RLS flags, policies, views): the inventory difference
//      (migrated DB minus schema-only DB) must be listed exactly in
//      docs/DATABASE.md. An unlisted index/constraint/trigger/policy fails
//      the job.
//
// Requires an admin connection that may CREATE DATABASE (and, on a fresh CI
// cluster, the throwaway sms_owner/sms_app roles). Nothing here is used at
// runtime; production never runs this script.
//
// Env:
//   SCHEMA_DRIFT_DATABASE_URL  admin URL (superuser / CREATEDB). Optional:
//                              falls back to POSTGRES_USER/POSTGRES_PASSWORD
//                              /POSTGRES_HOST/POSTGRES_PORT against the local
//                              dev database (the root .env values).

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath, URL } from "node:url";
import pg from "pg";

const here = dirname(fileURLToPath(import.meta.url));
const backendDir = resolve(here, "..");
const repoRoot = resolve(backendDir, "..");
const allowListFile = resolve(repoRoot, "docs", "DATABASE.md");

for (const candidate of [
  resolve(backendDir, ".env"),
  resolve(repoRoot, ".env"),
]) {
  if (existsSync(candidate)) {
    process.loadEnvFile(candidate);
    break;
  }
}

function out(line = "") {
  process.stdout.write(`${line}\n`);
}

function fail(message) {
  process.stderr.write(`schema-drift: ${message}\n`);
}

function adminDatabaseUrl() {
  const explicit = process.env.SCHEMA_DRIFT_DATABASE_URL;
  if (explicit) return explicit;

  const user = process.env.POSTGRES_USER ?? "postgres";
  const password = process.env["POSTGRES_PASSWORD"];
  if (!password) {
    throw new Error(
      "SCHEMA_DRIFT_DATABASE_URL is not set and POSTGRES_PASSWORD is missing (see docs/DATABASE.md)",
    );
  }
  const url = new URL("postgresql://localhost");
  url.username = user;
  url.password = password;
  url.hostname = process.env.POSTGRES_HOST ?? "localhost";
  url.port = process.env.POSTGRES_PORT ?? "5432";
  url.pathname = "/postgres";
  return url.toString();
}

function databaseUrlFor(adminUrl, databaseName) {
  const url = new URL(adminUrl);
  url.pathname = `/${databaseName}`;
  return url.toString();
}

function withCreateDatabase(adminUrl) {
  const url = new URL(adminUrl);
  url.pathname = "/postgres";
  return url.toString();
}

// --- Prisma CLI -------------------------------------------------------------

const require = createRequire(import.meta.url);
const prismaPackagePath = require.resolve("prisma/package.json");
const prismaPackage = JSON.parse(readFileSync(prismaPackagePath, "utf8"));
const prismaCli = resolve(dirname(prismaPackagePath), prismaPackage.bin.prisma);

function runPrisma(args, env = {}, allowedStatuses = [0]) {
  const result = spawnSync(process.execPath, [prismaCli, ...args], {
    cwd: backendDir,
    env: { ...process.env, ...env },
    encoding: "utf8",
  });
  const status = result.status ?? 1;
  if (!allowedStatuses.includes(status)) {
    throw new Error(
      `prisma ${args.join(" ")} failed (exit ${status}):\n${result.stdout}\n${result.stderr}`,
    );
  }
  return { status, stdout: result.stdout, stderr: result.stderr };
}

// --- Allow-list (docs/DATABASE.md) ------------------------------------------

const ALLOWLIST_START = "<!-- schema-drift:allowlist:start -->";
const ALLOWLIST_END = "<!-- schema-drift:allowlist:end -->";

function parseAllowList() {
  if (!existsSync(allowListFile)) {
    throw new Error(`allow-list file not found: ${allowListFile}`);
  }
  const lines = readFileSync(allowListFile, "utf8").split(/\r?\n/);
  const start = lines.findIndex((line) => line.trim() === ALLOWLIST_START);
  const end = lines.findIndex((line) => line.trim() === ALLOWLIST_END);
  if (start < 0 || end < 0 || end < start) {
    throw new Error(
      `docs/DATABASE.md is missing the ${ALLOWLIST_START} / ${ALLOWLIST_END} block`,
    );
  }
  const entries = new Set();
  for (const raw of lines.slice(start + 1, end)) {
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) continue;
    if (entries.has(line)) {
      throw new Error(`duplicate allow-list entry: ${line}`);
    }
    entries.add(line);
  }
  return entries;
}

/** Object names referenced by an allow-list key (for the diff-SQL check). */
function allowListNames(entries) {
  const names = new Set();
  for (const entry of entries) {
    const colon = entry.indexOf(":");
    const body = colon >= 0 ? entry.slice(colon + 1) : entry;
    for (const segment of body.split(".")) {
      const name = segment.replace(/\(.*$/, "");
      if (name) names.add(name);
    }
  }
  return names;
}

// --- Catalog inventory ------------------------------------------------------

const norm = (value) =>
  String(value ?? "")
    .replace(/\s+/g, " ")
    .trim();

const INVENTORY_QUERIES = {
  extensions: `SELECT extname AS name FROM pg_extension WHERE extname <> 'plpgsql'`,
  schemas: `SELECT nspname AS name FROM pg_namespace
            WHERE nspname NOT IN ('public', 'pg_catalog', 'information_schema')
              AND nspname NOT LIKE 'pg_toast%' AND nspname NOT LIKE 'pg_temp%'`,
  indexes: `SELECT n.nspname AS schema_name,
                   ci.relname AS index_name,
                   pg_get_indexdef(ci.oid) AS definition
            FROM pg_class ci
            JOIN pg_index i ON i.indexrelid = ci.oid
            JOIN pg_class ct ON ct.oid = i.indrelid
            JOIN pg_namespace n ON n.oid = ci.relnamespace
            WHERE ci.relkind = 'i'
              AND n.nspname IN ('public', 'app')
              AND ct.relname <> '_prisma_migrations'
              AND NOT EXISTS (
                SELECT 1 FROM pg_constraint con WHERE con.conindid = ci.oid
              )`,
  constraints: `SELECT n.nspname AS schema_name,
                       c.relname AS table_name,
                       con.conname AS name,
                       con.contype AS kind
                FROM pg_constraint con
                JOIN pg_class c ON c.oid = con.conrelid
                JOIN pg_namespace n ON n.oid = c.relnamespace
                WHERE con.contype IN ('c', 'x')
                  AND n.nspname IN ('public', 'app')
                  AND c.relname <> '_prisma_migrations'`,
  triggers: `SELECT n.nspname AS schema_name,
                    c.relname AS table_name,
                    t.tgname AS name
             FROM pg_trigger t
             JOIN pg_class c ON c.oid = t.tgrelid
             JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE NOT t.tgisinternal
               AND n.nspname IN ('public', 'app')
               AND c.relname <> '_prisma_migrations'`,
  functions: `SELECT n.nspname AS schema_name,
                     p.proname AS name,
                     oidvectortypes(p.proargtypes) AS arg_types
              FROM pg_proc p
              JOIN pg_namespace n ON n.oid = p.pronamespace
              WHERE n.nspname IN ('public', 'app')
                AND NOT EXISTS (
                  SELECT 1 FROM pg_depend d
                  WHERE d.objid = p.oid AND d.deptype = 'e'
                )`,
  policies: `SELECT schemaname AS schema_name, tablename AS table_name, policyname AS name
             FROM pg_policies WHERE schemaname IN ('public', 'app')`,
  rls: `SELECT n.nspname AS schema_name,
               c.relname AS table_name,
               c.relrowsecurity AS enabled,
               c.relforcerowsecurity AS forced
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE c.relkind = 'r'
          AND n.nspname IN ('public', 'app')
          AND c.relname <> '_prisma_migrations'`,
  views: `SELECT n.nspname AS schema_name, c.relname AS name
          FROM pg_class c
          JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE c.relkind IN ('v', 'm') AND n.nspname IN ('public', 'app')`,
};

async function inventory(connectionString) {
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    const entries = new Map();
    const add = (key, definition = "") => {
      if (entries.has(key)) {
        throw new Error(`duplicate catalog object key: ${key}`);
      }
      entries.set(key, definition);
    };

    for (const row of (await client.query(INVENTORY_QUERIES.extensions)).rows) {
      add(`extension:${row.name}`);
    }
    for (const row of (await client.query(INVENTORY_QUERIES.schemas)).rows) {
      add(`schema:${row.name}`);
    }
    for (const row of (await client.query(INVENTORY_QUERIES.indexes)).rows) {
      add(`index:${row.schema_name}.${row.index_name}`, norm(row.definition));
    }
    for (const row of (await client.query(INVENTORY_QUERIES.constraints))
      .rows) {
      const kind = row.kind === "c" ? "check" : "exclusion";
      add(`${kind}:${row.schema_name}.${row.table_name}.${row.name}`);
    }
    for (const row of (await client.query(INVENTORY_QUERIES.triggers)).rows) {
      add(`trigger:${row.schema_name}.${row.table_name}.${row.name}`);
    }
    for (const row of (await client.query(INVENTORY_QUERIES.functions)).rows) {
      const args = norm(row.arg_types).replace(/\s*,\s*/g, ",");
      add(`function:${row.schema_name}.${row.name}(${args})`);
    }
    for (const row of (await client.query(INVENTORY_QUERIES.policies)).rows) {
      add(`policy:${row.schema_name}.${row.table_name}.${row.name}`);
    }
    for (const row of (await client.query(INVENTORY_QUERIES.rls)).rows) {
      if (row.enabled && row.forced) {
        add(`rls:${row.schema_name}.${row.table_name}`);
      } else if (row.enabled || row.forced) {
        add(
          `rls_incomplete:${row.schema_name}.${row.table_name}`,
          `enabled=${row.enabled},forced=${row.forced}`,
        );
      }
    }
    for (const row of (await client.query(INVENTORY_QUERIES.views)).rows) {
      add(`view:${row.schema_name}.${row.name}`);
    }
    return entries;
  } finally {
    await client.end();
  }
}

// --- Diff SQL guard ---------------------------------------------------------

/** Statements of a diff script that reference no allow-listed object. */
function unlistedDiffStatements(script, allowNames) {
  const unlisted = [];
  const body = script
    .split(/\r?\n/)
    .filter((line) => !line.trimStart().startsWith("--"))
    .join("\n");
  for (const statement of body.split(";")) {
    const trimmed = statement.trim();
    if (trimmed === "") continue;
    const identifiers = [...trimmed.matchAll(/"([A-Za-z0-9_]+)"/g)].map(
      (match) => match[1],
    );
    const allowed =
      identifiers.some((name) => allowNames.has(name)) ||
      // Prisma's diff also emits this placeholder comment-only statement.
      trimmed.startsWith("--");
    if (!allowed) {
      unlisted.push(trimmed.replace(/\s+/g, " ").slice(0, 160));
    }
  }
  return unlisted;
}

// --- Main -------------------------------------------------------------------

async function main() {
  const adminUrl = adminDatabaseUrl();
  const allowList = parseAllowList();
  const allowNames = allowListNames(allowList);

  const suffix = `${Date.now().toString(36)}_${process.pid}`;
  const migratedDb = `sms_drift_mig_${suffix}`;
  const schemaDb = `sms_drift_schema_${suffix}`;
  const migratedUrl = databaseUrlFor(adminUrl, migratedDb);
  const schemaUrl = databaseUrlFor(adminUrl, schemaDb);
  const serverUrl = withCreateDatabase(adminUrl);

  const admin = new pg.Client({ connectionString: serverUrl });
  await admin.connect();
  let created = [];
  try {
    // Throwaway cluster bootstrap (CI): migrations reference these role names
    // (grants in P1-05, default privileges); they are created NOLOGIN.
    for (const role of ["sms_owner", "sms_app"]) {
      const existing = await admin.query(
        "SELECT 1 FROM pg_roles WHERE rolname = $1",
        [role],
      );
      if (existing.rowCount === 0) {
        await admin.query(
          `CREATE ROLE ${role} NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`,
        );
        out(`schema-drift: created throwaway role ${role}`);
      }
    }

    for (const name of [migratedDb, schemaDb]) {
      await admin.query(`CREATE DATABASE "${name}"`);
      created.push(name);
    }

    // 1. Apply all migrations to the empty database.
    const deploy = runPrisma(["migrate", "deploy"], {
      MIGRATION_DATABASE_URL: migratedUrl,
      SHADOW_DATABASE_URL: "",
    });
    const migrationCount = (
      deploy.stdout.match(/Applying migration `[^`]+`/g) ?? []
    ).length;
    out(
      `schema-drift: applied ${migrationCount} migration(s) to ${migratedDb}`,
    );

    // 2. Build the schema-only database from schema.prisma.
    const schemaDdl = runPrisma(
      [
        "migrate",
        "diff",
        "--from-empty",
        "--to-schema",
        "prisma/schema.prisma",
        "--script",
      ],
      { MIGRATION_DATABASE_URL: migratedUrl, SHADOW_DATABASE_URL: "" },
    ).stdout;
    const schemaClient = new pg.Client({ connectionString: schemaUrl });
    await schemaClient.connect();
    try {
      await schemaClient.query(schemaDdl);
    } finally {
      await schemaClient.end();
    }

    // 3. Prisma-modeled state must match schema.prisma.
    const prismaDiff = runPrisma(
      [
        "migrate",
        "diff",
        "--from-config-datasource",
        "--to-schema",
        "prisma/schema.prisma",
        "--script",
        "--exit-code",
      ],
      { MIGRATION_DATABASE_URL: migratedUrl, SHADOW_DATABASE_URL: "" },
      [0, 2],
    );
    const unlistedStatements =
      prismaDiff.status === 2
        ? unlistedDiffStatements(prismaDiff.stdout, allowNames)
        : [];
    if (prismaDiff.status === 2 && unlistedStatements.length === 0) {
      out("schema-drift: prisma migrate diff non-empty but fully allow-listed");
    }

    // 4. Custom-object inventory difference.
    const migrated = await inventory(migratedUrl);
    const schemaOnly = await inventory(schemaUrl);

    const extra = [...migrated.keys()].filter((key) => !schemaOnly.has(key));
    const missing = [...schemaOnly.keys()].filter((key) => !migrated.has(key));
    const changed = [...migrated.keys()].filter(
      (key) => schemaOnly.has(key) && migrated.get(key) !== schemaOnly.get(key),
    );
    const unlisted = extra.filter((key) => !allowList.has(key));
    const stale = [...allowList].filter((key) => !migrated.has(key));

    const summary = {};
    for (const key of extra) {
      const kind = key.slice(0, key.indexOf(":"));
      summary[kind] = (summary[kind] ?? 0) + 1;
    }
    out(
      `schema-drift: custom objects in migrations: ${extra.length} ` +
        `(${Object.entries(summary)
          .map(([kind, count]) => `${kind}=${count}`)
          .join(", ")})`,
    );

    const problems = [];
    if (unlisted.length > 0) {
      problems.push(
        `unlisted custom objects in migrations (add them to docs/DATABASE.md or remove them):\n  ${unlisted.join("\n  ")}`,
      );
    }
    if (missing.length > 0) {
      problems.push(
        `objects declared in schema.prisma but missing from migrations:\n  ${missing.join("\n  ")}`,
      );
    }
    if (changed.length > 0) {
      const details = changed
        .map(
          (key) =>
            `${key}\n    migrations: ${migrated.get(key)}\n    schema:     ${schemaOnly.get(key)}`,
        )
        .join("\n  ");
      problems.push(
        `objects whose definition drifts from schema.prisma:\n  ${details}`,
      );
    }
    if (stale.length > 0) {
      problems.push(
        `allow-list entries that no longer exist (remove them from docs/DATABASE.md):\n  ${stale.join("\n  ")}`,
      );
    }
    if (unlistedStatements.length > 0) {
      problems.push(
        `prisma migrate diff statements not covered by the allow-list:\n  ${unlistedStatements.join("\n  ")}`,
      );
    }

    if (problems.length > 0) {
      for (const problem of problems) fail(problem);
      throw new Error(
        `schema drift check failed (${problems.length} problem(s))`,
      );
    }
    out(
      `schema-drift: OK — ${extra.length} custom objects, all allow-listed; ` +
        "no unlisted drift",
    );
  } finally {
    for (const name of created) {
      await admin
        .query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`)
        .catch((error) => fail(`could not drop ${name}: ${error.message}`));
    }
    await admin.end();
  }
}

main().catch((error) => {
  fail(error.message);
  process.exitCode = 1;
});
