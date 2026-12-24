# Locked Dependency Versions (P0-03)

- **Resolved:** 2026-11-11 · **Environment:** Node v24.22.2, npm 11.19.1 (bundled with Node 24)
- **Method:** `npm view` only (no installs). The `latest` dist-tag was **not** trusted: every 🔒 package was resolved inside its TRD-allowed range by taking the **newest stable (non-prerelease) version whose npm publish date is ≤ 2026-10-28** (14-day freshness rule, PO directive 2026-11-11; where the newest stable was fresher, the previous stable in the same range was chosen).
- **Rule of change:** any version bump beyond the major/minor noted below requires an ADR entry in `docs/06_Plan.md` (TRD §1.5). Prisma stays on **7.10.1** until ADR-012 is superseded.

## 1. Platform notes

| Component | Version | Note |
|---|---|---|
| Node.js | 24.22.2 (local dev) | TRD range `>=24.19.0 <25`; pinned via `.nvmrc` = 24 and `engines` (P0-02) |
| npm | 11.19.1 | Bundled with Node 24; engines `>=11 <12` |

## 2. Exact rows locked by TRD (✅ verbatim)

| Package | Locked | Published (UTC) |
|---|---|---|
| `@nestjs/common` | **12.5.1** (exact; security bump — ADR-014, was 12.1.1) | 2026-11-16 |
| `@nestjs/core` | **12.5.1** (exact; security bump — ADR-014, was 12.1.1) | 2026-11-16 |
| `@nestjs/platform-express` | **12.5.1** (exact; security bump — ADR-014, was 12.1.1) | 2026-11-16 |
| `@nestjs/testing` | **12.5.1** (exact; security bump — ADR-014, was 12.1.1) | 2026-11-16 |
| `prisma` (CLI) | **7.10.1** (exact) | 2026-10-15 |
| `@prisma/client` | **7.10.1** (exact) | 2026-10-15 |
| `@prisma/adapter-pg` | **7.10.1** (exact) | 2026-10-15 |

⚠️ **Prisma trap reminder:** `npm install prisma` resolves the 8-RC line. Always install with the exact version suffix (`prisma@7.10.1`).

## 3. TRD floor rows (min version verified to exist; newest stable kept)

| Package | TRD floor / range | Locked | Published (UTC) |
|---|---|---|---|
| `zod` | ≥ 4.6.5 (4.x) | **4.6.7** | 2026-10-12 |
| `tailwindcss` | ≥ 4.3.3 (4.x) | **4.3.3** | 2026-07-16 |
| `@tailwindcss/postcss` | 4.x | **4.3.3** | 2026-07-16 |
| `@tanstack/react-query` | ≥ 5.104.0 (5.x) | **5.105.0** | 2026-10-26 |
| `next` | security bump: **16.4.6** exact (ADR-014; was 16.3.x/16.3.8), never canary | **16.4.6** | 2026-11-09 |
| `typescript` | 6.x (≥ 6.0) | **6.0.3** | 2026-04-16 |

## 4. Backend (`backend/`) — resolved 🔒 rows

| Package | TRD range | Locked | Published (UTC) |
|---|---|---|---|
| `@nestjs/cli` | 12.x | **12.0.11** | 2026-10-27 |
| `@nestjs/schematics` | 12.x | **12.0.12** | 2026-10-28 |
| `@nestjs/config` | newest declaring Nest 12 | **12.0.1** | 2026-09-22 |
| `@nestjs/swagger` | newest declaring Nest 12 | **12.0.5** | 2026-10-27 |
| `@nestjs/throttler` | newest declaring Nest 12 | **6.7.1** | 2026-09-24 |
| `@nestjs/schedule` | newest declaring Nest 12 | **12.0.2** | 2026-09-14 |
| `rxjs` (Nest 12 peer `^7.1.0`) | 7.x | **7.8.2** | 2025-02-22 |
| `reflect-metadata` (Nest 12 peer `^0.1.12 || ^0.2.0`) | latest 0.2.x | **0.2.2** | 2024-03-29 |
| `nestjs-cls` | newest declaring Nest 12 | **7.0.2** | 2026-10-27 |
| `nestjs-pino` | latest | **5.3.1** | 2026-10-02 |
| `pino` | latest | **10.4.0** | 2026-10-02 |
| `pino-http` | latest | **11.0.0** | 2025-10-04 |
| `pg` | 8.x | **8.23.1** | 2026-09-30 |
| `@types/pg` (types for pg 8.x; matches pg 8.23.1) | 8.x | **8.23.1** | 2026-08-17 |
| `argon2` | latest 0.4x | **0.45.1** | 2026-07-21 |
| `openid-client` | v6 line | **6.8.8** | 2026-09-05 |
| `nodemailer` | latest | **10.2.1** | 2026-10-22 |
| `@types/nodemailer` | latest | **8.0.2** | 2026-09-15 |
| `sharp` | latest | **0.35.5** | 2026-09-27 |
| `file-type` | latest (ESM) | **22.2.0** | 2026-10-14 |
| `multer` (chosen over `busboy`, TRD allows either — Decisions WF-06) | latest | **2.5.0** | 2026-10-22 |

> Installed on `main` at **P2-01** (2026-12-23): `@nestjs/config` 12.0.1, `@nestjs/schedule` 12.0.2, `@nestjs/swagger` 12.0.5, `@nestjs/throttler` 6.7.1, `nestjs-cls` 7.0.2, `nestjs-pino` 5.3.1, `pino` 10.4.0, `pino-http` 11.0.0, `helmet` 8.3.0, `cookie-parser` 1.4.7, `zod` 4.6.7 (backend), plus dev `supertest` 7.3.1, `@types/supertest` 7.2.1, `@types/cookie-parser` 1.4.10. Trivial root `overrides` for transitive advisories: see Decisions log WF-24/WF-25.

> Note (2026-11-20): `@nestjs/platform-express@12.5.1` pins `multer` **exactly 2.5.0** — identical to the WF-06 selection; the future direct `multer@2.5.0 -E` install (P6-03) dedupes to one copy.

> Installed on `main` at **P6-04/P6-03/P6-07** (2026-12-24): `sharp` 0.35.5, `file-type` 22.2.0, `multer` 2.5.0 (backend; `multer` dedupes with platform-express's copy, `@types/multer` 2.3.0 as devDep) and `browser-image-compression` 2.0.2 (frontend) — all rows from this lock, exact. Lock regenerated in the Linux `node:24-bookworm` container per WF-21; `npm audit --omit=dev --audit-level=high` → 0 vulnerabilities.
| `@types/multer` | latest | **2.3.0** | 2026-09-28 |
| `helmet` | latest | **8.3.0** | 2026-07-12 |
| `cookie-parser` | latest | **1.4.7** | 2024-10-08 |
| `@types/cookie-parser` (types for cookie-parser; no peer constraints, added at P2-01) | latest | **1.4.10** | 2025-10-24 |
| `otplib` | latest | **13.5.0** | 2026-08-21 |
| `vitest` | latest (Node 24 compatible) | **5.0.5** | 2026-10-15 |
| `supertest` | latest | **7.3.1** | 2026-10-02 |
| `@types/supertest` (types for supertest 7.x; no peer constraints) | latest | **7.2.1** | 2026-07-14 |
| `@vitest/coverage-v8` | latest (lockstep with vitest) | **5.0.5** | 2026-10-15 |

## 5. Frontend (`frontend/`) — resolved 🔒 rows

| Package | TRD range | Locked | Published (UTC) |
|---|---|---|---|
| `react` | 19.2.x | **19.2.9** | 2026-10-14 |
| `react-dom` | 19.2.x | **19.2.9** | 2026-10-14 |
| `@tanstack/react-table` | 8.x | **8.21.3** | 2025-04-14 |
| `@tanstack/react-virtual` | 3.x | **3.14.23** | 2026-10-26 |
| `react-hook-form` | 7.x | **7.91.0** | 2026-10-23 |
| `@hookform/resolvers` | newest supporting Zod 4 | **6.0.2** | 2026-10-28 |
| `nuqs` | 2.x | **2.10.2** | 2026-10-08 |
| `next-intl` | 4.x | **4.14.9** | 2026-10-02 |
| `class-variance-authority` | latest | **0.7.1** | 2024-11-26 |
| `clsx` | latest | **2.1.1** | 2024-04-23 |
| `tailwind-merge` | latest | **3.7.0** | 2026-09-12 |
| `lucide-react` | latest | **1.63.0** | 2026-10-28 |
| `sonner` | latest | **2.0.8** | 2026-08-09 |
| `browser-image-compression` | 2.x | **2.0.2** | 2023-03-06 |
| `date-fns` | 4.x | **4.4.0** | 2026-05-29 |
| `@testing-library/react` | latest | **16.3.3** | 2026-08-27 |
| `msw` | 2.x | **2.15.0** | 2026-07-08 |
| `@playwright/test` | latest | **1.64.1** | 2026-10-14 |
| `@axe-core/playwright` | latest | **4.14.0** | 2026-10-15 |
| `@types/node` (Node 24 line) | 24.x | **24.19.2** | 2026-10-09 |
| `@types/react` (react 19.2.x) | 19.x | **19.3.0** | 2026-09-09 |
| `@types/react-dom` (peers `@types/react ^19.3.0`) | 19.x | **19.3.0** | 2026-09-09 |
| `eslint-plugin-react-hooks` (peer incl. ESLint `^9 \|\| ^10`) | latest | **7.1.1** | 2026-04-17 |
| `@next/eslint-plugin-next` (taken from the next 16.3.x line; rule set independent of the installed next version — next is now 16.4.6 per ADR-014, plugin bump optional later) | 16.3.x | **16.3.8** | 2026-09-30 |

## 6. Tooling (root) — resolved 🔒 rows

| Package | TRD range | Locked | Published (UTC) |
|---|---|---|---|
| `eslint` | 9.x | **9.39.5** | 2026-07-10 |
| `typescript-eslint` | latest | **8.72.1** | 2026-10-26 |
| `eslint-plugin-jsx-a11y` | latest | **6.10.2** | 2024-10-26 |
| `prettier` | 3.x | **3.9.10** | 2026-10-10 |
| `lint-staged` | latest | **17.6.0** | 2026-09-26 |
| `husky` | latest | **9.1.7** | 2024-11-18 |

## 7. Nest 12 support evidence (peerDependencies of the locked versions)

| Package | Locked | `@nestjs/common` peer | Nest 12 allowed |
|---|---|---|---|
| `@nestjs/config` | 12.0.1 | `^11.0.0 \|\| ^12.0.0` | ✅ |
| `@nestjs/swagger` | 12.0.5 | `^12.0.0` | ✅ |
| `@nestjs/throttler` | 6.7.1 | `^7.0.0 \|\| ^8.0.0 \|\| ^9.0.0 \|\| ^10.0.0 \|\| ^11.0.0 \|\| ^12.0.0` | ✅ |
| `@nestjs/schedule` | 12.0.2 | `^11.0.0 \|\| ^12.0.0` | ✅ |
| `nestjs-cls` | 7.0.2 | `>= 10 < 13` (semver-includes 12.x) | ✅ |

Additional: `@hookform/resolvers` 6.0.2 peer `"zod": "^3.25.0 || ^4.0.0"` → Zod 4 supported ✅.

## 8. Deferred (not npm-resolvable here)

| Item | Locked when | Note |
|---|---|---|
| Dev Compose images `postgres:18`, `axllent/mailpit` | ✔ P0-06 (see **§10**) | Pinned `tag@sha256` in `docker-compose.yml` (TRD §1.1 🔒) |
| Dev object storage | **None in MVP (ADR-013 rev. 2026-11-20)** | Files on the host's private disk via `STORAGE_DRIVER=local`; S3 driver, `S3_*` env and signed URLs out of MVP; `@aws-sdk/*` rows removed from this lock |
| `trivy` | P0-10 | Go/binary tool; pin version in CI image-scan wiring, not npm |
| Radix primitives (vendored shadcn/ui) | P4-01 | Unified `radix-ui` package stands at 1.8.1 (2026-10-12) as reference; exact primitive versions are pinned when components are vendored |

## 9. Binary tool locks

| Tool | Version | Recorded | Note |
|---|---|---|---|
| `gitleaks` | **8.30.1** | 2026-11-12 (`gitleaks version`) | pre-commit staged scan (`gitleaks git --pre-commit --staged -v`, command verified against this version's `--help`); CI will run the same pinned binary at P0-10 (not gitleaks-action) |

## 10. Dev Compose images (P0-06) — pinned tag + digest (each pulled by the agent; no assumed digests)

| Image | Pinned as | Observed version | Verified | Notes |
|---|---|---|---|---|
| `postgres` | `postgres:18@sha256:e3d24f6906d0760bf4da0dae872415391ededefad23fd471c47dc53b0ddf3c42` | PG_VERSION **18.6**-1.pgdg13+2 | 2026-11-12 | Volume mount point verified via image inspection: `/var/lib/postgresql` (PG18 changed from the old `/…/data`); `PGDATA=/var/lib/postgresql/18/docker` |
| `axllent/mailpit` | `axllent/mailpit:v1.33.1@sha256:aef2aacc11f075ec0fb6874275ee4a421e688e11a96ebb296134d1735c7761ce` | **v1.33.1** (read from the binary inside the image) | 2026-11-12 | `:v1.33.1` tag digest verified identical to the `latest` digest at pull time |
