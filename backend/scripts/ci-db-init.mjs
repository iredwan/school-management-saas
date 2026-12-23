#!/usr/bin/env node
// CI helper (P2-14): creates the throwaway runtime roles + `sms_test` database
// on the GitHub Actions postgres service container. Local development uses
// init/00-roles.sh instead. Never used in production.
//
// Env: ADMIN_DATABASE_URL (superuser), SMS_OWNER_PASSWORD, SMS_APP_PASSWORD.

import process from "node:process";
import pg from "pg";

const adminUrl = process.env.ADMIN_DATABASE_URL;
const ownerPassword = process.env.SMS_OWNER_PASSWORD;
const appPassword = process.env.SMS_APP_PASSWORD;

if (!adminUrl || !ownerPassword || !appPassword) {
  process.stderr.write(
    "ci-db-init: ADMIN_DATABASE_URL, SMS_OWNER_PASSWORD and SMS_APP_PASSWORD are required\n",
  );
  process.exit(1);
}

/** SQL string literal escaping (identifiers below are fixed constants). */
const quote = (value) => `'${String(value).replace(/'/g, "''")}'`;

const client = new pg.Client({ connectionString: adminUrl });
await client.connect();
try {
  for (const [role, password] of [
    ["sms_owner", ownerPassword],
    ["sms_app", appPassword],
  ]) {
    const existing = await client.query(
      "SELECT 1 FROM pg_roles WHERE rolname = $1",
      [role],
    );
    if (existing.rowCount === 0) {
      await client.query(
        `CREATE ROLE ${role} LOGIN PASSWORD ${quote(password)} NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`,
      );
      process.stdout.write(`ci-db-init: created role ${role}\n`);
    }
  }

  const database = await client.query(
    "SELECT 1 FROM pg_database WHERE datname = 'sms_test'",
  );
  if (database.rowCount === 0) {
    await client.query("CREATE DATABASE sms_test OWNER sms_owner");
    process.stdout.write(
      "ci-db-init: created database sms_test (owner sms_owner)\n",
    );
  }
} finally {
  await client.end();
}
