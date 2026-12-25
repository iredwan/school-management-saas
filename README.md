# School Management SaaS

Multi-tenant School Management SaaS — **NestJS 12 + Next.js 16 + PostgreSQL 18 (RLS) + Prisma 7.10.1**.

## Start here

1. Read the six context documents in `docs/` (`01_PRD.md` … `06_Plan.md`).
2. Business specification (Bengali): `docs/00_Business_Spec_bn.md`.
3. AI agents: rules are in `AGENTS.md` (Kilo Code; mirrored in `CLAUDE.md` / `.cursorrules`).
4. Implementation progress and next task: `docs/06_Plan.md` → **Current pointer**.

## Prerequisites

- **Node.js 24 LTS** (repo pins it: `.nvmrc` = `24`, `engines` + `engine-strict=true`; npm 11 ships with Node 24). Check with `node -v`.
- **Docker Desktop running** (Windows uses the WSL2 backend; Linux Docker Engine works too). The dev stack is Postgres 18 + Mailpit only — **there is no S3/MinIO service** (ADR-013): uploaded files live on the local disk via `STORAGE_DRIVER=local`.
- Git.

## Quickstart

**PowerShell**

```powershell
git clone https://github.com/iredwan/school-management-saas.git
cd school-management-saas

Copy-Item .env.example .env      # then edit placeholders; NEVER commit the real .env

docker compose up -d             # postgres :5432 + mailpit :8025/:1025 (local only)

npm ci
npm run build                    # contracts → backend → frontend (in that order)
```

**bash (Git Bash / WSL / macOS / Linux)**

```bash
git clone https://github.com/iredwan/school-management-saas.git
cd school-management-saas

cp .env.example .env             # then edit placeholders; NEVER commit the real .env

# P6-02: private file storage directory (must exist and be writable; the
# backend refuses to boot otherwise). Use the absolute path set in STORAGE_LOCAL_DIR.
mkdir -p storage-private

docker compose up -d

npm ci
npm run build
```

**Apply database migrations (first run, and after pulling new ones):**

```bash
npm run prisma:migrate:deploy -w backend   # uses MIGRATION_DATABASE_URL (sms_owner) from the root .env
```

- Migrations live in `backend/prisma/migrations/` (`20261123000000` extensions + `app.*` functions, `20261123220957` auth/identity models, `20261219094500` users.status enum fix, plus one per later task). Custom SQL that Prisma cannot express (CHECKs, partial/exclusion indexes, triggers, functions) is appended inside the migration file itself — never edit an applied migration.
- Create a new migration (dev only): `npm run prisma:migrate:dev -w backend -- --create-only --name <name>` — uses `SHADOW_DATABASE_URL` (`sms_shadow`, created by `init/00-roles.sh`) per WF-22 / ADR-012.
- Runtime connections use `DATABASE_URL` (`sms_app`); DDL/migrations use `MIGRATION_DATABASE_URL` (`sms_owner`) — see `backend/prisma.config.ts` (ADR-012). Table privileges for `sms_app` arrived in **P1-05**; every tenant table has forced RLS since **P1-07** (a query without the `app.current_school_id` transaction context returns 0 rows).

**Seed dev/test data (optional, dev/test only — refuses `NODE_ENV=production`):**

```bash
npm run db:seed -w backend     # builds, then runs dist/database/seed/main.js as sms_app
```

**Bootstrap the Platform Super Admin (P3-14, D-4):** the only way to create a Super Admin — no HTTP route accepts a platform role (register rejects unknown keys):

```bash
ADMIN_PASSWORD='<strong-password>' npm run admin:create -w backend -- --email admin@example.com --name "Platform Admin"
```

Prints the TOTP `otpauth://` URI and 10 single-use recovery codes **once** — add the secret to an authenticator app and store the codes safely. The first valid TOTP code at login confirms the enrolment; a recovery code can be used instead of a TOTP code. The password is read from `ADMIN_PASSWORD` (never from argv). The command refuses an already-registered email and writes a `platform.admin_create` audit row.

Creates (idempotently — a second run prints "already seeded" and changes nothing) one Super Admin (`super.admin@seed.example.test`), two active schools (`seed-school-a`, `seed-school-b`) with their settings, an admin/teacher/accountant membership per school, and the academic structure (current academic year 2026, 3 classes × 2 sections, 3 subjects) per school. The remaining `05_Schema.md` §9 fixtures land with their tables: password credentials (P3-03), students (P8), invoices/payments (P10), grading scale (P11).

**Run the dev servers (two terminals):**

```powershell
npm run start:dev -w backend     # http://localhost:4000  (health: /health/live)
npm run dev -w frontend          # http://localhost:3000
```

```bash
npm run start:dev -w backend
npm run dev -w frontend
```

- Backend health: `http://localhost:4000/health/live` → `{"status":"ok"}`
- Frontend: `http://localhost:3000`
- **Mailpit UI** (catches all dev SMTP): `http://localhost:8025` (SMTP on `:1025`)

> **PowerShell `curl` note:** in PowerShell, `curl` is an alias for `Invoke-WebRequest`, not curl.
> Use **`curl.exe`** explicitly: `curl.exe http://localhost:4000/health/live`.

**Checks (same as CI):**

```bash
npm run lint
npm run typecheck
npm test
npm run build
npm run schema:drift -w backend   # needs local Postgres (creates + drops throwaway DBs)
npm run openapi:export -w backend # regenerates docs/openapi.json (dev-only /api/docs is served at runtime)
```

**Schema drift gate (CI job `schema-drift`):** applies all migrations to throwaway databases and fails when the database carries a custom object (partial index, CHECK, trigger, function, RLS policy, view) that is not in the allow-list in **`docs/DATABASE.md`**. Locally it uses `SCHEMA_DRIFT_DATABASE_URL` (admin URL with CREATEDB), or falls back to `POSTGRES_USER`/`POSTGRES_PASSWORD` against `localhost:5432` from the root `.env`. Every new custom object must be added to `docs/DATABASE.md` in the same commit as its migration.

**Integration tests (real PostgreSQL):** the suites in `backend/test/integration/` need a database with all migrations applied. Setup runs as its owner role (`DATABASE_URL`); the `sms_app` probes (grants, RLS, `PrismaService`/`forTenant()`/`tenantTransaction()`) connect as the runtime role (`SMS_APP_DATABASE_URL`, same database). Point all three URLs at the `sms_test` database (same credentials as `.env`, database name `sms_test`):

```bash
export MIGRATION_DATABASE_URL=<your MIGRATION_DATABASE_URL with /sms_test>
export DATABASE_URL=<the same sms_owner URL for /sms_test>
export SMS_APP_DATABASE_URL=<your DATABASE_URL (sms_app) with /sms_test>
npm run prisma:migrate:deploy -w backend
npm run test:integration -w backend
```

(PowerShell: `$env:MIGRATION_DATABASE_URL = "..."` / `$env:DATABASE_URL = "..."` / `$env:SMS_APP_DATABASE_URL = "..."`.)

CI runs the same suites in its `integration` job (a fresh `postgres:18` service container seeded by `backend/scripts/ci-db-init.mjs`), and the `compiled-boot` job proves the built artifact (`node backend/dist/main.js` under native Node ESM) answers `/health/live` → 200.

## Not implemented yet (do not fake it)

These are not available yet — they land with their plan tasks:

- RLS policies on tenant tables created so far — **done in P1-07** (every later tenant table gets `SELECT app.apply_tenant_isolation('<table>')` in its own migration; the `sms_app` grants are from **P1-05**; never-hard-delete REVOKEs — **P1-06** audit, **P10-01** finance, **P11-01** exams)
- Raw SQL anywhere outside `backend/src/database/tenant-raw.ts` — **enforced since P1-08b** (ESLint `no-restricted-syntax` in `eslint.config.mjs` + AST guard test `backend/src/database/raw-sql.guard.spec.ts`; `*Unsafe` variants are banned outright — use `PrismaService.forTenant(ctx)` for model operations and `PrismaService.tenantTransaction(ctx, fn)` for raw SQL / multi-statement units)
- Authentication flows (password/OTP/Google) — **P2/P3**; all frontend features — **P4+**

## Repository layout

```
├── docs/                        # 01_PRD … 06_Plan, DATABASE.md (custom-object allow-list), ADRs, VERSIONS.lock
├── packages/contracts/          # @sms/contracts — shared Zod contracts (ESM, built to dist/)
├── backend/                     # NestJS 12 API, port 4000
├── frontend/                    # Next.js 16 App Router, port 3000
├── init/00-roles.sh             # local Postgres roles + sms_dev/sms_test databases
├── docker-compose.yml           # dev only: postgres + mailpit (no S3 — ADR-013)
└── .github/workflows/ci.yml     # lint / typecheck / unit / contracts-consistency / schema-drift / integration / build (+openapi export) / compiled-boot / audit / secrets (gitleaks)
```

## Troubleshooting

- **Docker engine not running** — `docker version` fails with
  `error during connect ... dockerDesktopLinuxEngine` (or "cannot find the file specified").
  Start **Docker Desktop**, wait until it reports running, then retry `docker compose up -d`.
- **Port already in use** (`Bind for 0.0.0.0:5432 failed: port is already allocated`, or
  `EADDRINUSE :4000/:3000`) — another process owns the port.
  - PowerShell: `Get-NetTCPConnection -LocalPort 5432 | Select-Object OwningProcess; Get-Process -Id <pid>`
  - bash: `lsof -i :5432`
    Stop the conflicting process (or change the conflicting service), then retry. Dev ports:
    Postgres `5432`, Mailpit `8025`/`1025`, backend `4000`, frontend `3000`.
- **Node version mismatch** — with `engine-strict=true`, `npm ci`/`npm install` fails with an
  `Unsupported engine` / `EBADENGINE` error. Install Node 24 LTS and switch (`nvm use 24`), then
  verify with `node -v` (must be `v24.x` ≥ 24.19.0).
- **Fresh clone + typecheck** — the `typecheck` script builds `@sms/contracts` first; `dist/` is
  gitignored, so never assume it exists in a fresh checkout (WF-16).

## Handover deliverables (Business Spec §15)

| # | Deliverable | Location |
|---|---|---|
| 1 | Separate frontend/backend source | `frontend/`, `backend/` |
| 2 | Prisma schema + versioned migrations | `backend/prisma/schema.prisma`, `backend/prisma/migrations/` |
| 3 | `.env.example` without real credentials | `.env.example` |
| 4 | Root README with local setup | `README.md` |
| 5 | API documentation | `docs/API.md`, `docs/openapi.json` |
| 6 | Database relationship documentation | `docs/DATABASE.md`, `docs/05_Schema.md` |
| 7 | Security checklist + threat notes | `docs/SECURITY.md` |
| 8 | Test plan and commands | `docs/TEST-PLAN.md` |
| 9 | Development seed script | `npm run db:seed -w backend` (refuses production) |
| 10 | CI pipeline (lint/typecheck/tests/security scans) | `.github/workflows/ci.yml`, `.github/workflows/zap-baseline.yml` |
| 11 | Deployment runbook + migration instructions | `docs/RUNBOOK.md`, `docs/DEPLOYMENT.md` |
| 12 | Backup/restore procedure | `docs/RUNBOOK.md` §3 |
| 13 | Known limitations & deferred features | `docs/LIMITATIONS.md` |
| 14 | Role-based access + cross-tenant isolation tests | `backend/test/integration/tenant-isolation.spec.ts`, `role-permission-matrix.spec.ts`, `security-acceptance.spec.ts` |
| 15 | Architecture Decision Records | `docs/adr/` + `docs/06_Plan.md` Decisions log |
| 16 | Docker Compose local environment | `docker-compose.yml` |
