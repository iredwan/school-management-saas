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

docker compose up -d

npm ci
npm run build
```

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
```

## Not implemented yet (do not fake it)

These commands will fail today — they land with their plan tasks:

- Database migrations (`prisma migrate`) — **P1-01** (schema/RLS/functions), **P1-03/P1-04** (models)
- `sms_app` grants SQL — **P1-05**
- Seed script `db:seed` (two tenants + Super Admin) — **P1-10**
- Super Admin bootstrap `admin:create` — **P3-14**
- Authentication flows (password/OTP/Google) — **P2/P3**; frontend features — **P4+**

## Repository layout

```
├── docs/                        # 01_PRD … 06_Plan, ADRs, VERSIONS.lock
├── packages/contracts/          # @sms/contracts — shared Zod contracts (ESM, built to dist/)
├── backend/                     # NestJS 12 API, port 4000
├── frontend/                    # Next.js 16 App Router, port 3000
├── init/00-roles.sh             # local Postgres roles + sms_dev/sms_test databases
├── docker-compose.yml           # dev only: postgres + mailpit (no S3 — ADR-013)
└── .github/workflows/ci.yml     # lint / typecheck / unit / build / audit / secrets (gitleaks)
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
