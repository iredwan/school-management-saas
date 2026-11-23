# ADR-012 — Prisma 7 configuration, tenant extension and RLS (P0-14 spike results)

- **Status:** Accepted (P0-14 spike result, 2026-11-23)
- **Evidence:** spike branch `spike/p0-14` (commits `6ae1b8d`, `f5a211e` — not merged); official docs
  verified 2026-11-23 against the **Prisma ORM v7 tree** (`www.prisma.io/docs/orm/v7/...`: Config API,
  Generating Prisma Client, Generators, Environment Variables, Transactions) — the default docs tree
  documents Prisma ORM 8 RC and was deliberately **not** used.
- **Versions proven:** `prisma --version` → CLI **7.10.1**, `@prisma/client` **7.10.1** (Query Compiler
  enabled), `@prisma/adapter-pg@7.10.1`, `pg 8.23.1` + `@types/pg 8.23.1` (locked `f64241e`→`c11b518`
  rows). Exact installs; `npm exec -w backend prisma -- --version` printed 7.10.1.

## Context

TRD §3.4 prescribes a tenant-aware Prisma Client (RLS via `app.current_school_id` + `forTenant()`
pattern), TRD §1.2 locks the Prisma 7.10.1 trio, and 05_Schema §2.2 prescribes ENABLE + FORCE + a
`tenant_isolation` policy. P0-14 was tasked to prove the Prisma 7 configuration design end-to-end on
the `sms_test` database with the two role-split connections (CLI/DDL = `sms_owner` via
`MIGRATION_DATABASE_URL`; runtime = `sms_app` via `DATABASE_URL`).

## Findings (each verified against the v7 docs or measured)

1. **Schema `datasource.url` is FORBIDDEN in Prisma 7** — `prisma generate` fails with P1012
   ("Move connection URLs for Migrate to `prisma.config.ts` …"). The schema keeps only
   `provider = "postgresql"`; the URL lives in `prisma.config.ts` (`datasource.url`,
   `MIGRATION_DATABASE_URL` = sms_owner) and the runtime connection is the driver adapter
   (`new PrismaPg({ connectionString: process.env.DATABASE_URL })`). **TRD §1.2/§3.4 implications
   captured below.**
2. **Prisma 7 does not auto-load `.env`.** Documented options: `dotenv` (a new package — rejected) or
   Node's builtin. We use **`process.loadEnvFile()`** (Node 24 builtin) inside `prisma.config.ts`
   with candidate paths (`.env`, `../.env`) — no new dependency. PO-approved.
3. **The `env()` config helper throws when the variable is unset**, which would break
   `prisma generate` in CI (generate needs no database). The documented pattern for optional vars is
   direct `process.env.X ?? ''` — adopted (`datasource.url = process.env.MIGRATION_DATABASE_URL ?? ''`).
   Proven: `prisma generate` runs with the URL unset and with a model-less schema.
4. **Telemetry/update-check: nothing to disable.** `CHECKPOINT_DISABLE` does not exist in 7.10.1 —
   zero `checkpoint`/`CHECKPOINT_DISABLE` references in the installed CLI bundle and client runtime,
   and the v7 environment-variables reference omits it (only `PRISMA_HIDE_UPDATE_MESSAGE`,
   `PRISMA_DISABLE_WARNINGS`, … remain). Additionally npm blocks install scripts by default, so
   `@scarf/scarf` telemetry never ran. Decision: set nothing; document instead.
5. **Generator `prisma-client`:** `output` required (`backend/src/generated/prisma`), options
   `runtime = "nodejs"`, `moduleFormat = "esm"`, `generatedFileExtension = "ts"`,
   `importFileExtension = "js"`; ESM imports follow our `.js` rule
   (`import { PrismaClient } from "../../generated/prisma/client.js"`). **`generate` runs with a
   model-less schema** (proven separately, 22 ms). The generated client **does not load `.env` at
   runtime** — the connection string is passed explicitly to the adapter.
6. **Dual connections proven:** `SELECT current_user` through the migration client returns
   `sms_owner`, through the runtime client returns `sms_app` (URLs redacted in all logs).
7. **`forTenant()` extension (TRD §3.4 pattern) works on Prisma 7 + adapter-pg:**
   `$extends({ query: { $allModels: { $allOperations } } })` wrapping
   `client.$transaction([set_config('app.current_school_id', id, true), query(args)])`.
   - Inside the transaction `SELECT current_setting('app.current_school_id', true)` returns the set
     id; **after the transaction, on the same pool, it returns `''`** — transaction-local, no leak.
   - **`$queryRaw`/`$executeRaw` are NOT covered by the `$allModels` query extension** (measured:
     wrapped-client raw call saw an empty setting). ⇒ TRD's "raw queries always in the forTenant
     pattern" needs an explicit wrapper: the interactive
     `tenantTransaction(client, schoolId, fn)` form
     (`$transaction(async (tx) => { set_config; fn(tx) })`) covers raw + model calls together —
     proven (setting visible, tenant rows visible, no leak after).
     **TRD §3.4 proposal (not applied):** codify `tenantTransaction` as the only sanctioned way to
     run raw SQL, and keep raw outside `$allOperations` expectations.
8. **RLS proven end-to-end** (table `spike_items`, ENABLE + FORCE + `tenant_isolation` policy on
   `app.current_school_id()`, function in schema `app`): school A's context cannot see/update/delete
   school B's rows (counts 0); no context → 0 rows (fail-closed) for model AND raw paths; cross-tenant
   INSERT fails (`P2039` with empty message — the adapter maps the 42501); `sms_app` has
   `rolsuper = false`, `rolbypassrls = false`. **Grant gap found:** `serial` columns need
   `GRANT USAGE ON SEQUENCE … TO sms_app` (table grants do not cover the sequence) — P1-05's grant
   list must include sequences for every serial/identity column.
9. **Concurrency:** 50 parallel wrapped calls across 10 school ids on a `max: 5` pool → **50/50 saw
   only their own tenant's rows** (counts consistent per school); no context bleed across pooled
   connection reuse.
10. **Performance:** 1000 simple wrapped calls — array-form `$transaction([set_config, query])`
    **3139 ms** vs interactive `tenantTransaction` **2958 ms** (~3 ms/call). Both work in Prisma 7 +
    adapter-pg; array-form is the TRD §3.4 pattern and is kept (interactive wrapper is required only
    for raw SQL).
11. **Fresh-state (rule 8):** `generated/prisma` is gitignored (`git check-ignore` proven). The
    `prisma generate` step must precede anything that compiles/types the backend — list of spots
    (implemented on the spike branch's `backend.typecheck` script; **proposed for P1-01** on main):
    backend `typecheck`, backend `build` (`nest build` compiles `src/generated/**`), CI
    `typecheck`/`unit`/`build` jobs, and local `start:dev`. Root `test` (backend health spec) does
    not need the client.
    Verified from `git clean -xdf -e .env` + `npm ci` + root `typecheck`/`test`/`build` — all green.
12. **CRITICAL tooling hazard discovered:** `git clean -xdf` on Windows npm-workspaces **deletes
    tracked files** — `node_modules/backend` is a junction to the real `backend/`, git clean walks it
    as an ignored directory, the paths it visits (`node_modules/backend/package.json`) do not match
    index paths (`backend/package.json`), so tracked files are treated as untracked and deleted
    (12 files wiped, incl. `backend/package.json`, `prisma.config.ts`, `schema.prisma`, `src/**`;
    restored from the index). **Accepted (WF-20, 2026-11-23): `git clean -xdf` is forbidden in this
    repository; fresh-state verification uses a fresh temp clone (P0-11 pattern).**

## Decision summary

1. Prisma 7.10.1 trio + `@types/pg`/`pg` 8.23.1, exact, installed as locked.
2. `backend/prisma.config.ts` with `process.loadEnvFile()` env loading and
   `datasource.url = MIGRATION_DATABASE_URL ?? ''`; schema datasource has **no `url`**; runtime
   client = `PrismaClient({ adapter: new PrismaPg({ connectionString: DATABASE_URL, max: 5 }) })`.
3. Tenant access via the `forTenant()` extension (TRD §3.4 array-form) for model operations and the
   interactive `tenantTransaction` wrapper for raw SQL; both transaction-local with no setting leak.
4. RLS DDL pattern (schema `app` + STABLE function + ENABLE/FORCE + `tenant_isolation` policy)
   confirmed as specified by 05_Schema §2.2; P1-05 must add sequence grants.
5. `prisma generate` ordering (WF-16 pattern) required before backend typecheck/build/CI — proposed
   as part of P1-01.

## Consequences

- P1-01 can implement the real schema/config on `main` using exactly this design (the spike branch
  stays as reference, not merged).
- The `git clean -xdf` hazard needs a PO decision (proposed repo rule above) — it is independent of
  Prisma and affects every Windows npm-workspaces checkout.
- If Prisma's Zod/locale or adapter behavior changes in a future 7.x, the pinned spike script
  (`spike/p0-14`) re-proves the assumptions.

## 13. Shadow database and missing `MIGRATION_DATABASE_URL` — real verification (P1-01, 2026-11-23)

### 13.1 `migrate dev` without `CREATEDB` — REAL TEST

Command (throwaway database `p101_shadow_probe`, owner `sms_owner`, no extra privileges):

```
npm exec -w backend prisma -- migrate dev --create-only --name probe
```

- **Result: FAILED**, exit code 1.
- Actual output: `Error: P3014` — `Prisma Migrate could not create the shadow database. Please make sure the
  database user has permission to create databases.` — original error: `ERROR: permission denied to create database`.
- Official docs (Prisma ORM v7, `prisma-migrate/understanding-prisma-migrate/shadow-database`): for PostgreSQL
  the migration user "must be a super user or have `CREATEDB` privilege" when Prisma creates the shadow
  database itself. The docs' own example of the failure matches our output (`permission denied to create database`).

### 13.2 `shadowDatabaseUrl` — REAL TEST (probe rerun with a dedicated shadow DB)

Setup: throwaway DBs `p101_shadow_probe` (migration target) and `p101_shadow_db` (shadow), both owned by
`sms_owner`; environment `SHADOW_DATABASE_URL` set inline; **no `CREATEDB` granted**.

```
npm exec -w backend prisma -- migrate dev --create-only --name probe
```

- **Result: SUCCESS**, exit code 0 — no `CREATEDB` required when `shadowDatabaseUrl` points at a database the
  migration user can already manipulate (it owns it).
- Behavior confirmed from docs + observation: with `shadowDatabaseUrl` the shadow database is **reset at the
  start of `migrate dev`** (contents dropped, not the database), and `url` must never equal `shadowDatabaseUrl`
  (docs warning: data loss). The shadow DB is used only by `migrate dev`/`migrate diff` — **`migrate deploy`,
  `migrate resolve` and production never touch it**.
- Documentation reference: `docs.nestjs.com` is irrelevant here; the authoritative page is
  `https://www.prisma.io/docs/orm/v7/prisma-migrate/understanding-prisma-migrate/shadow-database`
  (sections: "How the shadow database works", "Manually configuring the shadow database",
  "Shadow database user permissions").

**Recommendation (awaiting PO decision — not implemented):** create a dev-only `sms_shadow` database
(owned by `sms_owner`) in the compose init script, add `SHADOW_DATABASE_URL` to `.env.example`, and pass
`shadowDatabaseUrl` in `prisma.config.ts`. No `CREATEDB` grant is required for `sms_owner` with this setup.

**IMPLEMENTED (PO acceptance, 2026-11-23):** `init/00-roles.sh` now creates `sms_shadow`
(`OWNER sms_owner`, no role-attribute changes); `SHADOW_DATABASE_URL` present in `.env.example` (and local
`.env`); `prisma.config.ts` passes it through whenever set. Re-verified with a **real** migration run:
`migrate dev --create-only` against a fresh throwaway target succeeded (exit 0, no `P3014`), the shadow
database was **reset** by the run (a deliberately pre-created dummy table inside `sms_shadow` was wiped),
the migration history applied to the throwaway, and afterwards: `sms_owner.rolcreatedb` still `false`, no
leftover `prisma_migrate_shadow_db_*` databases, `sms_dev`/`sms_test` untouched, probe artifacts removed.

### 13.3 `MIGRATION_DATABASE_URL` missing/empty — REAL TEST

```
$env:MIGRATION_DATABASE_URL = ''   # config falls back to datasource.url = ''
npm exec -w backend prisma -- migrate deploy
```

- **Result: FAILED**, exit code 1 — and the failure is **misleading**: the Datasource line resolved to
  `PostgreSQL database "sms_test"` with **`sms_owner`** credentials (stale ambient values), failing with
  `P1000: Authentication failed ... credentials for "sms_owner" are not valid` — even though the rotated
  credentials in `.env` were valid at that moment for the intended target.
- Mechanism (observed): with `datasource.url = ''`, Prisma does **not** raise a "URL missing" configuration
  error; it falls back to ambient environment values (`DATABASE_URL` and previously loaded `process.env`
  state — Node's `process.loadEnvFile()` does **not** overwrite pre-existing environment variables), so
  stale/rotated values surface as unrelated authentication errors.
- A second probe with `MIGRATION_DATABASE_URL=''` but a valid `DATABASE_URL` pointing at a throwaway DB
  owned by `sms_app` showed `migrate deploy` would run as the **runtime role** — i.e. the fallback silently
  changes the executing role. Both behaviors are hazardous (confusing error; wrong-role DDL).

### 13.4 Documented remedy? — limitation + proposal

- The Prisma v7 config docs do **not** document a first-class "required URL" validation for
  `prisma.config.ts`. The documented `env()` helper **throws** when a variable is missing (a clean error),
  but using it for `datasource.url` breaks DB-free `prisma generate` in CI (Phase 3/P1-01b requirement).
- **Proposal (not implemented — PO decision):** keep `process.env.MIGRATION_DATABASE_URL ?? ''` so
  `generate`/`typecheck`/`build` stay database-free, and document in the ADR that DB-bound commands
  (`migrate deploy/dev/status`) require `MIGRATION_DATABASE_URL` to be set; optionally add a guard in the
  P1-08 `PrismaService`/CLI wrapper scripts (not `postinstall`) that fails with a clear message when a
  DB-bound command runs with an empty URL.

### 13.5 Evidence classification

- **Real tests (this spike):** P3014 failure (13.1); shadowDatabaseUrl success without CREATEDB (13.2);
  missing-URL fallback + misleading P1000 (13.3).
- **Official documentation:** shadow DB lifecycle/reset semantics, CREATEDB requirement, workarounds
  (13.1–13.2 references).
- **Recommendations (PO decision pending):** dev-only `sms_shadow` DB (13.2 recommendation); documented
  limitation + optional guard for missing URL (13.4).