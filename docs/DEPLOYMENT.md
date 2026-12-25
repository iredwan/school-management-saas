# DEPLOYMENT — Production configuration checklist (P15-06)

> Companion to `04_TRD.md` §8/§10, ADR-010 and ADR-013. Images are built from
> the repository root: `docker build -f backend/Dockerfile .` and
> `docker build -f frontend/Dockerfile .` (both run as the non-root `node`
> user and use `node:24-bookworm-slim`).

## 1. Images

| Image | Build | Run | Notes |
|---|---|---|---|
| `sms-backend` | `docker build -f backend/Dockerfile -t sms-backend:1.0.0 .` | `node backend/dist/main.js` (port 4000) | NestJS 12 ESM build; Prisma client compiled in; production deps only |
| `sms-frontend` | `docker build -f frontend/Dockerfile -t sms-frontend:1.0.0 .` | `node frontend/server.js` (port 3000) | Next.js 16 standalone output; only runtime files copied |

Both run as `USER node` (uid 1000) and listen on `0.0.0.0`.

## 2. Required environment (backend)

All validated at boot by the Zod env schema; the process exits on missing or
invalid configuration. Production-specific requirements:

- `NODE_ENV=production`, `PORT=4000`.
- `DATABASE_URL` → runtime role `sms_app` (no DDL, `NOBYPASSRLS`).
- `MIGRATION_DATABASE_URL` → owner role `sms_owner`, used **only** by the
  migration release step, never by the running app container.
- `FRONTEND_URL`, `API_BASE_URL`, `CORS_ALLOWED_ORIGINS` → exact production
  origins, no wildcards.
- `TRUST_PROXY` → exact reverse-proxy hop count (correct before relying on
  IP-based rate limits).
- `COOKIE_DOMAIN` (optional) / `COOKIE_SAME_SITE=lax`; the session cookie is
  `__Host-sms_sid` with `Secure` in production.
- `SESSION_SECRET`, `OTP_HMAC_SECRET`, `CURSOR_HMAC_SECRET` → independent
  32+ char random secrets from a secret manager.
- `STORAGE_DRIVER=local`, `STORAGE_LOCAL_DIR` → **absolute path on a
  persistent volume/disk outside any web root** (ADR-013 §3.7). Boot validates
  existence/writability and fails fast (ADR-013 §3.7 #1).
- SMTP and Google OAuth credentials for the production sender/domain.
- `UPLOAD_MAX_BYTES`, `UPLOAD_MAX_PIXELS`, `OTP_*`, `SESSION_*` per policy.

Frontend: only `NEXT_PUBLIC_API_BASE_URL` (public). Never put server secrets in
frontend env.

## 3. Topology (ADR-010)

- HTTPS-only at the reverse proxy (TLS termination, HSTS enabled by Helmet).
- Keep frontend and API on **sibling subdomains of one registrable domain**
  (`app.example.com`, `api.example.com`), or front both behind one origin with
  a reverse proxy so `SameSite=Lax` cookies remain first-party.
- Set `TRUST_PROXY` to the number of proxy hops in front of the backend.
- Only expose ports through the reverse proxy; the containers expose 4000/3000
  on the private network.

## 4. Storage & backups (ADR-013 §3.7)

- Mount `STORAGE_LOCAL_DIR` as a **persistent volume** shared only with the
  backend container; the directory must exist and be writable by uid 1000.
- Back up the database **and** the storage directory together on the same
  schedule/cutoff (see `docs/RUNBOOK.md`).

## 5. Release order & checks

1. Build/push images tagged with the release version (`1.0.0`).
2. Run migrations as a separate release step with `MIGRATION_DATABASE_URL`:
   `npm run prisma:migrate:deploy -w backend` (from the repo/CI, never from the
   runtime container).
3. Start the new backend and wait for `GET /health/ready` → 200.
4. Start/roll the frontend; verify `/login` renders and `NEXT_PUBLIC_API_BASE_URL`
   points at the API origin.
5. Rollback: redeploy the previous image tag; migrations are
   backward-compatible (expand/contract) — never `migrate reset` in production.

## 6. Verification performed (2026-12-25)

Local staging rehearsal on Docker Desktop: both images built, the backend
container connected to PostgreSQL with the `sms_app` role, the storage
directory mounted at `/data/storage` (owned by uid 1000), `/health/ready`
returned 200 and the frontend container served `/login` (200). Trivy image
scan: no HIGH/CRITICAL fixable vulnerabilities (see P15-04).
