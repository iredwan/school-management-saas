# 04 — Technical Requirements Document (TRD)

> **Read order:** 4 of 6 · **Authority:** On any technology conflict this file overrides the Bengali Business Spec (which says Express/Jest/`express-rate-limit`; those are replaced here).
> **Prepared:** 2026-10-26. Versions marked ✅ were verified against public release information on the date shown. Versions marked 🔒 are **range-locked**: the agent resolves the newest release *inside the stated range* during task `P0-03`, records the exact result in `docs/VERSIONS.lock.md`, and commits the lockfile. Never cross a major version without a new ADR.

---

## 1. Locked technology stack

### 1.1 Runtime & platform

| Component | Lock | Status | Notes |
|---|---|---|---|
| Node.js | **24.x LTS** (`>=24.19.0 <25`) | ✅ 24.19.0 seen 2026-08-03 | Pinned in `.nvmrc` + `engines`. Node 26 enters LTS 2026-10-28; moving to it requires ADR + full test pass (native deps: `sharp`, `argon2`) |
| npm | the version bundled with Node 24 | 🔒 | npm workspaces. Always `npm ci` in CI, never `npm install` |
| TypeScript | **6.0.x–6.x** (`^6.0.0`) | ✅ NestJS 12 tooling requires ≥ 6.0 | TypeScript 7 (native) is **forbidden** until NestJS CLI supports it |
| PostgreSQL | **18.x** (≥ 18.6) | ✅ 18.6 (Oct 2026) | Uses native `uuidv7()`, `NULLS NOT DISTINCT`, `security_invoker` views, `btree_gist`, `pg_trgm` (no `citext`: emails are lower-cased `text` — `05_Schema.md` §0) |
| Docker images (dev only) | `postgres:18`, `axllent/mailpit` | 🔒 pin tag + digest at `P0-06` | Not for production. **No object storage in MVP — files on the host's private disk, `STORAGE_DRIVER=local` (ADR-013)** |

### 1.2 Backend (`backend/`)

| Package | Lock | Status |
|---|---|---|
| `@nestjs/common` `@nestjs/core` `@nestjs/platform-express` `@nestjs/testing` | **12.5.1** (exact) | ✅ security bump 2026-11-20 (ADR-014; originally 12.1.1) |
| `@nestjs/cli` `@nestjs/schematics` | **12.x** | 🔒 |
| `@nestjs/config` `@nestjs/swagger` `@nestjs/throttler` `@nestjs/schedule` | newest releases that declare Nest 12 support | 🔒 |
| `nestjs-cls` (AsyncLocalStorage request context) | newest declaring Nest 12 support | 🔒 |
| `nestjs-pino` + `pino` + `pino-http` | latest | 🔒 |
| `prisma` (CLI) | **7.10.1** (exact) | ✅ released 2026-10-14 |
| `@prisma/client` `@prisma/adapter-pg` | **7.10.1** (exact, same as CLI) | ✅ |
| `pg` | 8.x (adapter peer) | 🔒 |
| `zod` | **4.x** (≥ 4.6.5, shared with frontend via contracts) | ✅ 4.6.5 on 2026-09-26 |
| `argon2` | latest 0.4x | 🔒 |
| `openid-client` | v6 line | 🔒 |
| `nodemailer` (+ `@types/nodemailer`) | latest | 🔒 |
| `sharp` | latest (prebuilt libvips) | 🔒 |
| `file-type` | latest (ESM) — magic-byte detection | 🔒 |
| `multer` (+ `@types/multer`) or `busboy` | latest | 🔒 |
| `helmet`, `cookie-parser` | latest | 🔒 |
| `otplib` (TOTP, Super Admin) | latest | 🔒 |
| Tests: `vitest`, `supertest`, `@vitest/coverage-v8` | latest compatible with Node 24 | 🔒 |

> ⚠️ **PRISMA TRAP — read twice.** As of 2026-10-23 `npm install prisma` (the `latest` tag) installs **Prisma 8 RC**, whose CLI does **not read `schema.prisma`** and has no `generate`/`migrate dev`/`db push`. The project is on **Prisma 7.10.1**. Always install with an explicit exact version (`npm i -E prisma@7.10.1 @prisma/client@7.10.1 @prisma/adapter-pg@7.10.1`). Never run `npx prisma@latest`. Dependabot/Renovate must ignore Prisma major bumps.

### 1.3 Frontend (`frontend/`)

| Package | Lock | Status |
|---|---|---|
| `next` | **16.4.6** (exact; security bump ADR-014; originally 16.3.8) | ✅ 2026-11-09 |
| `react` `react-dom` | 19.2.x (the version Next 16.3 declares) | 🔒 |
| `tailwindcss` + `@tailwindcss/postcss` | **4.3.x** (≥ 4.3.3) | ✅ 4.3.3 on 2026-09-26 |
| `@tanstack/react-query` | **5.x** (≥ 5.104.0) | ✅ 5.104.0 on 2026-09-26 |
| `@tanstack/react-table`, `@tanstack/react-virtual` | 8.x / 3.x | 🔒 |
| `react-hook-form`, `@hookform/resolvers` | 7.x / newest supporting Zod 4 | 🔒 |
| `zod` | same as backend (via contracts) | ✅ |
| `nuqs` (URL query state) | 2.x | 🔒 |
| `next-intl` | 4.x | 🔒 |
| `radix-ui` primitives via vendored shadcn/ui components, `class-variance-authority`, `clsx`, `tailwind-merge`, `lucide-react`, `sonner` | latest | 🔒 |
| `browser-image-compression` | 2.x | 🔒 |
| `date-fns` | 4.x | 🔒 |
| Tests: `vitest`, `@testing-library/react`, `msw` 2.x, `@playwright/test`, `@axe-core/playwright` | latest | 🔒 |

### 1.4 Tooling (root)
`eslint` 9.x flat config + `typescript-eslint` + `eslint-plugin-jsx-a11y` (frontend) · `prettier` 3.x · `lint-staged` + `husky` · `gitleaks` (CI + pre-commit) · `trivy` (CI image scan) · GitHub Actions. *(ADR-009: ESLint chosen over the NestJS-12 default `oxlint` for one lint config across both apps and a11y rules.)*

### 1.5 Version policy (enforced)
1. Exact versions (no `^`/`~`) for ✅ rows and for all framework-critical packages in committed `package.json` (`save-exact=true` in `.npmrc`).
2. `package-lock.json` is always committed. CI runs `npm ci`.
3. Agent must **never** run `npm update`, `npm audit fix --force`, `npx <tool>@latest init`, or `npm i <pkg>` without a version for framework-critical packages.
4. Security patches (patch-level) may be applied by Dependabot PRs; any minor/major bump = separate PR + ADR line in `06_Plan.md` "Decisions log".
5. Every added dependency needs a one-line justification in the PR; prefer the platform/standard library.
6. **Fresh-version rule:** never use a package version that was published less than 14 days ago (supply-chain protection). Resolve the newest stable version whose npm publish date is at least 14 days old; `docs/VERSIONS.lock.md` records the publish dates (see Decisions log WF-05, WF-07).

---

## 2. Repository layout (npm workspaces monorepo, separate deployables)

```text
school-management-saas/
├── AGENTS.md  CLAUDE.md  .cursorrules  .cursor/rules/project.mdc  README.md  .nvmrc  .npmrc  .editorconfig  .gitignore
├── package.json                 # workspaces: ["packages/*","backend","frontend"]
├── docker-compose.yml           # dev only: postgres, mailpit (no object storage; ADR-013)
├── .github/workflows/ci.yml
├── docs/ (01..06 files, adr/, VERSIONS.lock.md, API.md generated)
├── packages/
│   └── contracts/               # @sms/contracts — Zod schemas, inferred types, error codes, permission keys, role→permission map, pagination schema
│       └── src/{auth,common,schools,users,students,teachers,academics,admissions,attendance,fees,exams,notices,files,reports,audit,permissions,errors}/index.ts
├── backend/                     # NestJS 12 (ESM) — own build & Dockerfile
│   ├── prisma/{schema.prisma, migrations/, seed.ts, sql/ (rls.sql, grants.sql)}
│   ├── prisma.config.ts
│   ├── src/
│   │   ├── main.ts  app.module.ts
│   │   ├── config/            # env schema (Zod), config module
│   │   ├── database/          # PrismaService, tenant-client extension, transaction helper
│   │   ├── common/            # guards, decorators, filters, interceptors, pipes, pagination, request-context, audit
│   │   ├── storage/           # StorageDriver interface; local driver only (S3 out of MVP, ADR-013)
│   │   ├── mail/              # MailService (nodemailer), templates
│   │   ├── modules/
│   │   │   ├── auth/ sessions/ users/ schools/ memberships/
│   │   │   ├── academics/ students/ teachers/ admissions/ promotions/
│   │   │   ├── attendance/ fees/ exams/ notices/ files/ reports/
│   │   │   ├── dashboard/ audit/ platform/ health/
│   │   │   └── <module>/{<module>.module.ts, .controller.ts, .service.ts, .repository.ts, *.spec.ts}
│   │   └── generated/prisma/  # Prisma client output (gitignored)
│   ├── test/{integration,e2e,helpers}/
│   └── Dockerfile
└── frontend/                    # Next.js 16 App Router — own build & Dockerfile
    ├── src/
    │   ├── proxy.ts             # route pre-guard (cookie presence only)
    │   ├── app/(public)/…  app/(app)/app/…  app/(platform)/platform/…
    │   ├── components/{ui,layout,data-table,forms,feedback}/
    │   ├── features/<module>/{api.ts, hooks.ts, components/, schemas re-exported from contracts}
    │   ├── lib/{api/client.ts, auth, format, query-keys.ts, utils}
    │   ├── i18n/{request.ts, messages/{bn,en}.json}
    │   └── styles/tokens.css
    ├── tests/{unit,e2e}/
    └── Dockerfile
```
Rules: `frontend` and `backend` never import each other; both may import `@sms/contracts` only. `contracts` contains no framework code, no Node/DOM APIs, no secrets.

---

## 3. Backend architecture (NestJS 12, ESM, Express adapter)

### 3.1 Language/build conventions
- `"type": "module"`; `tsconfig`: `module: "nodenext"`, `moduleResolution: "nodenext"`, `target: "ES2023"`, `strict: true`, `noUncheckedIndexedAccess: true`, `experimentalDecorators` + `emitDecoratorMetadata: true`.
- **All relative imports include the `.js` extension** (e.g. `import { X } from './x.service.js'`). No default exports (except config files). No barrel files inside `modules/*` (avoids ESM circular-init bugs); `packages/contracts` has one public `index.ts` per domain.
- **DI safety:** always inject with an explicit token — `constructor(@Inject(StudentsRepository) private readonly repo: StudentsRepository)` — so DI never depends on emitted `design:paramtypes` (the test runner may not emit it). Injected classes are *value* imports (never `import type`).
- Validation uses **Zod via NestJS 12 Standard Schema support** (`@Body({ schema })`, `@Query({ schema })`, `@Param({ schema })` with the Standard Schema pipe registered globally). Task `P0-12` is a spike that confirms the exact API against docs.nestjs.com; if it differs, implement a small `ZodValidationPipe` and record ADR-003. **No `class-validator`/`class-transformer`.**
- OpenAPI generated from the same Zod schemas via `@nestjs/swagger`; served at `/api/docs` in non-production only; spec exported to `docs/openapi.json` in CI.

### 3.2 Module template & layering
`Controller` (HTTP, auth decorators, Zod parsing, no logic) → `Service` (business rules, transactions, audit calls) → `Repository` (only place that touches Prisma; always uses the tenant-scoped client). Cross-module calls go through exported services, never another module's repository.

### 3.3 Request pipeline (order is normative)
1. `helmet` → 2. body-size limit (`1 MB` JSON; uploads via multipart limits) → 3. `cookie-parser` → 4. CORS (exact origin allowlist from `CORS_ALLOWED_ORIGINS`, `credentials: true`) → 5. request-id (`X-Request-Id`) + `nestjs-pino` → 6. `nestjs-cls` context → 7. **`SessionGuard`** (cookie → hash → `auth_sessions` row; checks revoked/idle/absolute expiry, user status, school status; slides idle expiry) → 8. **`CsrfGuard`** (state-changing methods: `Origin`/`Referer` allowlist + `X-CSRF-Token` double-submit) → 9. **`TenantGuard`** (resolves active school from the session, verifies active membership, fills CLS: `userId`, `schoolId`, `role`, `platformMode`) → 10. **`VerifiedEmailGuard`** (where decorated) → 11. **`PermissionGuard`** (`@RequirePermission('students.write')`; permission map from contracts) → 12. `ThrottlerGuard` (named throttlers) → 13. Zod validation → 14. `IdempotencyInterceptor` (where `@Idempotent()`) → handler → 15. `AuditInterceptor`/explicit `AuditService.record()` → 16. `ResponseEnvelopeInterceptor` → 17. global `AllExceptionsFilter` (maps to the error envelope; no stack/SQL/secret leakage in production).
Public routes are explicit: `@Public()`.

### 3.4 Tenant isolation — defence in depth (ADR-004)
1. **App layer:** `TenantGuard` derives `schoolId` from the *session*, never from body/query/header (an `X-School-Id` header may only be a *selector* checked against memberships).
2. **Repository layer:** repositories obtain a Prisma client via `db.forTenant()` that injects the tenant into every statement.
3. **Database layer (authoritative): PostgreSQL Row-Level Security** on every tenant-owned table, `FORCE ROW LEVEL SECURITY`, runtime role `sms_app` is **not** the table owner and has **no `BYPASSRLS`**. Policies read `app.current_school_id()` (see `05_Schema.md` §3). Tenant-composite foreign keys make cross-school references impossible.
4. **Tests:** an automated suite proves (a) every table with a `school_id` column has RLS enabled+forced+policy, (b) a client with school A's context gets zero rows/404 for school B's IDs across every list/detail/mutation endpoint.
5. **Raw SQL (ADR-012):** the `forTenant()` query extension does **not** intercept `$queryRaw`/`$executeRaw`; raw database access is allowed **only** inside `tenantTransaction(base, schoolId, fn)` (interactive transaction that sets `app.current_school_id` first). The `*Unsafe` variants (`$queryRawUnsafe`, `$executeRawUnsafe`) are **forbidden outright**. Enforced by lint (P1-08b).

Reference implementation (Prisma client extension — verify behaviour in `P1-08`):

```ts
// backend/src/database/tenant-client.ts
import { PrismaClient } from '../generated/prisma/client.js';

export interface TenantCtx { schoolId?: string; userId?: string; platformMode?: boolean }

export function forTenant(base: PrismaClient, ctx: TenantCtx) {
  return base.$extends({
    name: 'tenant-rls',
    query: {
      $allModels: {
        async $allOperations({ args, query }) {
          const [, result] = await base.$transaction([
            base.$executeRaw`SELECT
              set_config('app.current_school_id', ${ctx.schoolId ?? ''}, true),
              set_config('app.current_user_id',   ${ctx.userId ?? ''},   true),
              set_config('app.platform_mode',     ${ctx.platformMode ? 'on' : 'off'}, true)`,
            query(args),
          ]);
          return result;
        },
      },
    },
  });
}
```
Multi-statement business operations use `db.tenantTransaction(ctx, async (tx) => …)` which opens **one** interactive transaction, sets the three settings with `set_config(..., true)` (transaction-local) first, then runs all statements. Raw SQL (`$queryRaw`) must always be tagged-template parameterised and executed inside the same pattern.

### 3.5 Cross-cutting rules
- **Errors:** thrown as typed `AppError(code, httpStatus, fieldErrors?)`; envelope `{ error: { code, message, fieldErrors? }, meta: { requestId } }`. Codes in `@sms/contracts/errors`.
- **Responses:** `{ data, meta:{requestId} }`; lists `data:{ items, page, pageSize, totalItems, totalPages }`; feeds `data:{ items, nextCursor }`.
- **Pagination:** one helper parses/validates `page`, `pageSize ∈ {10,25,50,100}`, `search` (2–100 chars, LIKE-escaped), `sortBy` (per-endpoint allowlist enum), `sortOrder`; always adds a stable tiebreaker (`id`). Cursor = base64url(JSON `{createdAt,id}`) + HMAC; invalid → 400.
- **Money:** Prisma `Decimal` / `NUMERIC(12,2)`; API transports decimals as **strings** (`"1250.00"`); no JS `number` arithmetic on money.
- **Time:** all `timestamptz` in UTC; business dates (`session_date`, `due_date`) are `date` in the school's timezone; conversions via `date-fns`/`Intl` only at the edges.
- **Idempotency:** `Idempotency-Key` header required on payment create, invoice generation, promotion execute, export create; stored in `idempotency_keys` (same key + same request hash → replay stored response; different hash → `409`).
- **Optimistic concurrency:** mutable aggregates carry `version`; updates use `WHERE id=? AND version=?`; mismatch → `409 CONFLICT`.
- **Audit:** `AuditService.record({action, targetType, targetId, summary})` for: auth failures/lockouts, role/membership changes, school status changes, student/teacher create/update/deactivate, payments (record/verify/reject/void), invoices (void), result publish/correct, attendance edits after finalize, exports, file upload/delete/download of documents, platform-support actions. `summary` stores field *names* and IDs, never passwords/OTPs/tokens or full PII.
- **Logging:** pino with redaction paths (`req.headers.authorization`, `req.headers.cookie`, `*.password`, `*.otp`, `*.token`, `res.headers["set-cookie"]`). No request bodies logged.
- **Background work:** `@nestjs/schedule` in-process crons (expired sessions/OTP/tokens purge, orphan-file cleanup, scheduled notice publish, idempotency-key expiry). Single instance in MVP (ADR-007); jobs are idempotent and use `pg_try_advisory_lock` so a future second instance is safe.
- **File handling:** see Business Spec §6.2 and `05_Schema.md` `file_assets`. Pipeline: stream with limit → temp → `file-type` magic-byte detection → allowlist (JPEG/PNG/WebP/PDF; DOCX only if enabled) → images: `sharp` decode (`limitInputPixels`), auto-orient, strip metadata, resize, encode WebP (JPEG fallback), generate variants (96/256/512 for photos) → store under random key → persist metadata → status `ready`. Storage keys are never user-derived; downloads always stream through an authorised endpoint (no direct or signed URLs — ADR-013; see §3.7). PDFs are served `Content-Disposition: attachment` + `nosniff`.

### 3.6 Auth implementation notes
- Password: `argon2` Argon2id with OWASP-recommended parameters recorded in `docs/SECURITY.md`; min 10 / max 128 chars; bundled common-password list rejected; dummy-hash verify for unknown emails; rehash on login when parameters change.
- Session token: 32 random bytes (base64url) in cookie `__Host-sms_sid` (prod) / `sms_sid` (dev); DB stores `sha256(token)`. Idle 60 min, absolute 12 h (configurable), "remember me" ≤ 14 d (disabled for admin/accountant roles by default). Rotate on login and on role/permission change; revoke all on password change/reset/suspension.
- OTP: 6 digits via `crypto.randomInt`; stored as `HMAC-SHA256(OTP_HMAC_SECRET, userId||code)`; constant-time compare; 10 min TTL; 5 attempts; 60 s resend cooldown; one active OTP per user.
- Google: `openid-client` authorization-code + **PKCE + state + nonce**; flow state stored in `oauth_flow_states` (hashed state, encrypted verifier); verify ID token signature/`aud`/`iss`/`nonce`/`email_verified`; link by `(provider, sub)`; never auto-merge with an unverified password account.
- Rate limits (`@nestjs/throttler`, per IP **and** per account key): login 10/15 min · register 5/h · OTP send 3/10 min/account · OTP verify 10/10 min · forgot-password 3/h · upload 30/10 min/user · general API 300/min/user. Behind a proxy: `TRUST_PROXY` set precisely to the proxy hop count.
- CSRF: `SameSite=Lax` + Origin allowlist + double-submit `X-CSRF-Token` (token from `GET /auth/csrf`).

### 3.7 Local storage requirements (ADR-013)

MVP stores files on the hosting server's own disk via the `local` driver. Non-negotiable requirements:

1. `STORAGE_LOCAL_DIR` must be an **absolute path outside any web/public root**. Config validation checks at boot that the directory **exists and is writable**; otherwise the process **exits** with a clear message.
2. File names are **random**; user input must never contribute to a path. **Path-traversal tests are mandatory** (e.g. `../`, absolute paths, encoded separators) in unit and integration suites.
3. Downloads always **stream through the authorised API endpoint** (`Content-Disposition: attachment` + `nosniff`). Direct/static file URLs are forbidden — **no signed URLs in MVP**.
4. **Backups must cover the database and the storage directory together** (consistency; rehearsed in the `P15-07` runbook).
5. In production the directory must live on a **persistent volume/disk** — never inside a container's ephemeral filesystem (`P15-06` production checklist).
6. Crossing the **free-disk threshold** must produce a clear error (upload rejected, operator-visible message) — never a silent partial write.
7. Sharing files across multiple backend instances requires a **separate ADR** (MVP is single-instance per ADR-007; the directory is assumed local).

---

## 4. Frontend architecture (Next.js 16 App Router)
- **Server Components by default**; Client Components only for interactivity. Data fetching for authenticated lists happens client-side via TanStack Query against the NestJS API (cookies sent with `credentials: 'include'`); initial shell may use Server Components that forward the cookie to `/auth/me`. Never cache user-specific responses in shared caches (`cache: 'no-store'`).
- **API client** (`lib/api/client.ts`): single fetch wrapper → adds `X-CSRF-Token`, `Idempotency-Key` (for opted-in calls, reused on retry), parses envelope, throws typed `ApiError`, implements the global mapping from `02_AppFlow.md` §1.3.
- **Query keys** centralised in `lib/query-keys.ts`; invalidate by domain after mutations. Default `staleTime` 30 s lists / 60 s `me`; `retry: 1` for GET, `0` for mutations.
- **Forms:** React Hook Form + `zodResolver` using the *same* Zod schemas from `@sms/contracts`; server `fieldErrors` mapped by name.
- **URL state:** table page/size/search/filters/sort via `nuqs`; changing any filter resets page to 1.
- **Security:** no tokens/PII in `localStorage`/`sessionStorage`/logs/analytics; strict CSP with nonces (set in `proxy.ts`); no `dangerouslySetInnerHTML` (notice bodies rendered through a Markdown→React renderer with an allowlist); `Referrer-Policy: no-referrer` on reset/accept pages; `next/image` remote patterns empty (photos come through the API as same-origin/proxied URLs).
- **Env:** only `NEXT_PUBLIC_API_BASE_URL` (and optional public client IDs). No server secrets in frontend env.
- **Deployment topology:** production uses sibling subdomains of one registrable domain (`app.example.com`, `api.example.com`) so cookies are first-party; if not possible, front both with one reverse proxy origin (ADR-010).

---

## 5. Third-party services & APIs

| Service | Purpose | Constraints |
|---|---|---|
| **Google Identity (OIDC)** | Sign-in | Discovery doc `https://accounts.google.com/.well-known/openid-configuration`; scopes `openid email profile`; exact redirect URI allowlist; secret only in backend env |
| **SMTP provider** (any; Mailpit locally) | Verification OTP, password reset, invitations | Credentials in env only; SPF/DKIM/DMARC on production sender domain; failures return generic message; check provider free-tier limits before choosing (D-7) |
| *(no file/object storage service)* | — | **MVP stores files on the host's private disk via the `local` driver (ADR-013). No S3, no emulator, no CDN.** Downloads only via the authorised API (§3.7) |
| *(none else)* | — | **No payment gateway, SMS, analytics, error-tracking SaaS or CDN in MVP.** Any addition requires a PRD change |

---

## 6. `@sms/contracts` (single source of truth for the API surface)
Exports per domain: Zod request/response schemas + `z.infer` types · `ErrorCode` enum · `Permission` string-literal union (`students.read`, `fees.payments.verify`, …) · `ROLE_PERMISSIONS: Record<Role, Permission[]>` (fixed roles, ADR-006) · `PageQuerySchema(sortFields)` · enums mirrored from Postgres (`PaymentStatus`, `AttendanceStatus`, …). Built with `tsc` to ESM; consumed by backend (validation, OpenAPI) and frontend (forms, types; `transpilePackages`). A test asserts every Prisma enum value exists in contracts and vice-versa.

## 7. Security constraints (all MUST be test-covered)

| ID | Constraint |
|---|---|
| S-01 | HTTPS only in production; HSTS; secure cookies; no tokens in URLs/`localStorage` |
| S-02 | Every non-`@Public()` route passes Session → Tenant → Permission guards; a test enumerates all routes and fails if any lacks them |
| S-03 | `school_id` is never read from client input; RLS is enabled+forced on all tenant tables; cross-tenant IDs return `404` |
| S-04 | Zod `.strict()` on all inputs (unknown keys rejected); `role`, `schoolId`, `emailVerified` never accepted from clients |
| S-05 | Argon2id; password policy §3.6; no plaintext secrets/OTP/token storage (hash/HMAC only) |
| S-06 | Rate limits §3.6 on auth, OTP, reset, upload; lockout responses carry `Retry-After` |
| S-07 | Generic responses for register/forgot/login (no enumeration); constant-ish timing |
| S-08 | CORS exact-origin allowlist; credentials only for that list; CSRF guard on all state-changing calls |
| S-09 | Helmet headers; `Cache-Control: no-store` on authenticated/sensitive responses; CSP nonce on frontend |
| S-10 | Uploads: magic-byte + allowlist + size/pixel limits + EXIF/GPS stripped + random keys + private storage directory + authorised download + audit |
| S-11 | CSV exports: formula-injection prefixing, row limit, permission scope, UTF-8 BOM, audit |
| S-12 | Money/result/role/export actions audited (append-only; runtime DB role has no UPDATE/DELETE on `audit_logs`) |
| S-13 | Payment recorder ≠ verifier unless school override; financial rows never hard-deleted |
| S-14 | Idempotency on duplicate-prone mutations |
| S-15 | No stack traces/SQL/secret/internal paths in error responses (production) |
| S-16 | Logs redact secrets; no sensitive student data in logs |
| S-17 | Dependencies: lockfile, `npm audit --omit=dev --audit-level=high` gate, Dependabot, gitleaks, Trivy |
| S-18 | Runtime DB role least-privilege (no DDL, no BYPASSRLS); migrations run by a separate owner role in a release step |
| S-19 | Suspended user/school ⇒ immediate session revocation and API denial |
| S-20 | Super Admin cross-tenant access only in `platformMode`, always audited; TOTP for Super Admin (D-4) |

## 8. Environment variables (backend) — names are normative

`NODE_ENV, PORT, DATABASE_URL (sms_app), MIGRATION_DATABASE_URL (sms_owner), FRONTEND_URL, API_BASE_URL, CORS_ALLOWED_ORIGINS, TRUST_PROXY, SESSION_SECRET, SESSION_ABSOLUTE_TTL_HOURS, SESSION_IDLE_TTL_MINUTES, COOKIE_DOMAIN, COOKIE_SAME_SITE, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI, SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER, SMTP_PASSWORD, SMTP_FROM_EMAIL, SMTP_FROM_NAME, OTP_TTL_MINUTES, OTP_MAX_ATTEMPTS, OTP_RESEND_COOLDOWN_SECONDS, OTP_HMAC_SECRET, PASSWORD_RESET_TTL_MINUTES, STORAGE_DRIVER (local), STORAGE_LOCAL_DIR (absolute path), UPLOAD_MAX_BYTES, UPLOAD_MAX_PIXELS, CURSOR_HMAC_SECRET, LOG_LEVEL`. Validated at boot by a Zod schema; the process **exits** on invalid/missing config. `.env.example` has placeholders only. Frontend: `NEXT_PUBLIC_API_BASE_URL`.

## 9. Scripts (root & apps) — must exist

Root: `dev` (docker compose up + both apps) · `lint` · `typecheck` · `test` · `test:e2e` · `format`. Backend: `start:dev`, `build`, `start:prod`, `prisma:generate`, `prisma:migrate:dev`, `prisma:migrate:deploy`, `db:seed` (dev/test only; refuses when `NODE_ENV=production`), `admin:create`, `openapi:export`, `test`, `test:integration`. Frontend: `dev`, `build`, `start`, `test`, `test:e2e`.

## 10. CI (GitHub Actions) — required jobs
`install (npm ci, cache)` → parallel: `lint` · `typecheck` · `unit` · `integration (postgres:18 service, migrations + RLS suite)` · `contracts-consistency` · `build (both apps + docker build)` · `e2e (Playwright + axe, against compose stack)` · `audit (npm audit --omit=dev --audit-level=high)` · `secrets (gitleaks)` · `image-scan (trivy)`. Merge requires all green.

## 11. Architecture Decision Records (summary; full text in `docs/adr/`)

| ADR | Decision |
|---|---|
| 001 | npm-workspaces monorepo with `@sms/contracts`; apps remain separate build/deploy units |
| 002 | NestJS 12 ESM + Express adapter (user requirement: NestJS) |
| 003 | Zod through Standard Schema for validation + OpenAPI; no class-validator |
| 004 | RLS as authoritative tenant boundary + Prisma tenant extension |
| 005 | Server-side sessions in PostgreSQL (hashed token), not JWT |
| 006 | Fixed roles with code-defined permission map (no custom roles in MVP) |
| 007 | No Redis/queue in MVP; single backend instance; in-process cron; in-memory throttler |
| 008 | Node 24 LTS now; Node 26 after LTS + dependency verification |
| 009 | ESLint 9 + Prettier (not oxlint) across the monorepo |
| 010 | Same-site subdomain (or single-origin proxy) deployment topology |
| 011 | PostgreSQL 18 `uuidv7()` primary keys |
| 012 | Prisma 7.10.x pinned; Prisma 8 evaluated only after GA + migration guide |
| 013 | No object storage in MVP: files on the host's private disk via `STORAGE_DRIVER=local`; `StorageDriver` interface kept, single `local` implementation; S3 driver, `S3_*` env and signed URLs removed |
| 014 | Security-driven minor bumps out-of-cycle: next 16.3.8→16.4.6, @nestjs/{common,core,platform-express,testing} 12.1.1→12.5.1 — prod `npm audit` gate (critical/high) takes precedence over the fresh-version rule (security exception, WF-14) |

## 12. Explicitly forbidden
Express-specific code outside Nest adapters · CommonJS output · `class-validator` · `localStorage` for auth/PII · `any` without a justified `// eslint-disable-next-line` · raw string-built SQL · `prisma db push` outside throwaway local DBs · editing an applied migration · hard-deleting financial/result/audit rows · reading `school_id` from request input · `npx <pkg>@latest` for framework tools · adding dependencies not listed here without an ADR.
