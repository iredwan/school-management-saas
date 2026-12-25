#!/usr/bin/env node
// P15-04 — dependency review gate (S-17).
// 1. Every committed dependency must be an exact version (TRD §1.5, no ^/~).
// 2. The lockfile must exist and be committed.
// 3. `npm audit --omit=dev --audit-level=high` must report no high/critical
//    vulnerability in the production dependency tree.
// Exits non-zero on any violation so CI fails the merge.

import { spawnSync } from "node:child_process";
import console from "node:console";
import process from "node:process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const manifestPaths = [
  "package.json",
  "backend/package.json",
  "frontend/package.json",
  "packages/contracts/package.json",
];

const failures = [];

if (!existsSync(resolve(root, "package-lock.json"))) {
  failures.push("package-lock.json is missing (must be committed)");
}

for (const rel of manifestPaths) {
  const full = resolve(root, rel);
  if (!existsSync(full)) continue;
  const manifest = JSON.parse(readFileSync(full, "utf8"));
  for (const section of ["dependencies", "devDependencies"]) {
    const entries = Object.entries(manifest[section] ?? {});
    for (const [name, version] of entries) {
      if (typeof version !== "string") {
        failures.push(`${rel} ${section}.${name} has a non-string version`);
        continue;
      }
      // Workspace protocol and local file references are allowed verbatim.
      if (version.startsWith("workspace:") || version.startsWith("file:")) {
        continue;
      }
      if (/^[~^*]|^latest$/.test(version)) {
        failures.push(
          `${rel} ${section}.${name} = "${version}" is not an exact version (TRD §1.5)`,
        );
      }
    }
  }
}

const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const audit = spawnSync(
  npm,
  ["audit", "--omit=dev", "--audit-level=high", "--json"],
  { cwd: root, encoding: "utf8", shell: process.platform === "win32" },
);
if (audit.status !== 0) {
  let summary = "npm audit --omit=dev --audit-level=high failed";
  try {
    const parsed = JSON.parse(audit.stdout);
    const counts = parsed.metadata?.vulnerabilities ?? {};
    summary += ` (high=${counts.high ?? 0}, critical=${counts.critical ?? 0})`;
  } catch {
    // keep the generic summary when npm prints non-JSON
  }
  if (audit.error) summary += ` (${audit.error.message})`;
  failures.push(summary);
}

if (failures.length > 0) {
  console.error("Dependency review failed:");
  for (const failure of failures) console.error(` - ${failure}`);
  process.exit(1);
}

console.log(
  "Dependency review OK: exact versions, lockfile present, 0 high/critical production advisories.",
);
