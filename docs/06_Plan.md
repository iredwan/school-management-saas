# 06 — Implementation Plan (atomic, sequential)

> **Read order:** 6 of 6 · **This file is a living document. The coding agent MUST update it after every completed step** (see `CLAUDE.md`).
> **Supersedes** the phase numbering in Business Spec §10 (that list stays a business reference). IDs here are authoritative.

## How to use this plan
1. Work **strictly in order**. Do not start `Pn-xx` while an earlier unchecked task exists, unless the task says `[parallel-ok]`.
2. One task = one small commit (Conventional Commit, e.g. `feat(students): add repository (P8-04)`).
3. A task is **done** only when its *Verify* condition passes **and** the Definition of Done (below) holds. Then: tick `[x]`, add the commit hash and date, append a line to the **Progress log**, update **Current pointer**.
4. If a task is ambiguous, blocked or needs a decision (D-1…D-9), **stop**, write it under **Blockers**, and ask the Product Owner. Never guess scope; never build anything listed in PRD §6 Non-Goals.
5. If you must deviate (different API, library issue), write the deviation in the **Decisions log** *before* coding it.

## Definition of Done (every task)
- [ ] Code + migration (if any) + tests written; `npm run lint`, `typecheck`, relevant tests pass locally.
- [ ] For tenant data: RLS policy present, tenant-isolation test + permission test added.
- [ ] Zod schemas live in `@sms/contracts`; OpenAPI regenerated; no `any`.
- [ ] Loading/empty/error states + a11y checks for UI work (`03_UI_Spec.md`).
- [ ] Audit events added for sensitive actions (TRD §3.5).
- [ ] No secrets/PII in logs, fixtures or commits.
- [ ] This plan updated.

## Current pointer
**Next task:** `P1-01` · **Last completed:** `P0-14` · **Updated:** 2026-11-23

## Blockers
_(none)_

## Decisions log
| Date | ID | Decision / deviation | Reason |
|---|---|---|---|
| 2026-10-26 | ADR-001…012 | See TRD §11 | Initial architecture |
| 2026-11-11 | WF-01 | `docs/06_Plan.md` is updated in a **separate commit after** the code commit (replaces the AGENTS.md/CLAUDE.md "same commit" rule) | Plan tick needs the code commit hash — PO directive 2026-11-11 |
| 2026-11-11 | WF-02 | Idempotency-Key required **only** for payment create, invoice generation, promotion execute, export create; audit covers **all** sensitive actions | Confirms TRD §3.5; supersedes broader AGENTS.md wording — PO directive 2026-11-11 |
| 2026-11-11 | WF-03 | Local development uses **Node 24 LTS**; Node 26 may be considered later only after verifying dependencies (sharp, argon2, Prisma) per ADR-008 | PO decision 2026-11-11; resolves the Node-version blocker |
| 2026-11-11 | WF-05 | Version-lock method: `npm view` only (no installs); `latest` tag not trusted — newest stable resolved **inside the TRD range** with publish date ≤ 14 days; prereleases excluded; Nest-12 peer evidence recorded | PO directive 2026-11-11 (P0-03 rules) |
| 2026-11-11 | WF-06 | Upload parser: **multer 2.5.0** chosen over `busboy` (both TRD §1.2-allowed); integrates with Nest platform-express `FileInterceptor` + size limits | Either option allowed by TRD; plan rule "log deviations before coding" |
| 2026-11-12 | WF-07 | TRD §1.5 rule 6 added: no dependency version younger than **14 npm-publish days** may be used (supply-chain protection) | PO directive 2026-11-12; formalizes the P0-03 cutoff (WF-05) as a standing policy |
| 2026-11-12 | WF-08 | eslint 9.x is upstream-EOL; ESLint 10 migration will be re-evaluated at P0-09 after verifying ESLint 10 support (dependency verification, per ADR-008 practice) | PO directive 2026-11-12 |
| 2026-11-20 | WF-08-CLOSED | **ESLint 9-এই থাকছে** (jsx-a11y 6.10.2 ESLint 10 সমর্থন করে না — peer `^9` পর্যন্ত); jsx-a11y যখন ESLint 10 peer ঘোষণা করবে তখন পুনর্বিবেচনা | PO decision 2026-11-20; supersedes WF-08-REC recommendation |
| 2026-11-20 | **ADR-014 / WF-14** | Security-driven minor bumps: **next 16.3.8→16.4.6** (critical RCE cluster), **@nestjs/{common,core,platform-express,testing} 12.1.1→12.5.1** (multer DoS) — **security exception to the 14-day fresh-version rule** (fixes published 2026-11-09/16, i.e. <14 days; cause: critical/high prod advisories; `npm audit signatures` verified post-install). Release notes reviewed: no breaking changes (backports/fixes/additive only). Advisory IDs not embedded in repo text (gitleaks FP policy) — reproducible via `npm audit --omit=dev --json` at the pre-bump lockfile | PO decision 2026-11-20, option (A); full text `docs/adr/014-security-driven-minor-bumps.md` |
| 2026-11-20 | WF-12 | Next telemetry disabled at project level: `process.env.NEXT_TELEMETRY_DISABLED ??= '1'` at the top of `frontend/next.config.ts` (runs in every `next` CLI invocation before the telemetry check; committed + cross-platform, no extra tooling) | PO rule 3 (P0-09); env-file alternative would be gitignored or need cross-env |
| 2026-11-20 | WF-13 | `eslint-config-next` is **not** installed; root flat config wires only the three minimal plugins (jsx-a11y 6.10.2, react-hooks 7.1.1, @next/eslint-plugin-next 16.3.8 — all locked) | eslint-config-next would drag a duplicate preset/peer stack over the existing root ESLint 9 flat config |
| 2026-11-21 | WF-15 | **Default branch = `main`** (local, `origin`, and the CI `push` trigger all track `main`; the pre-2026-11-21 `master` trigger line was fixed in ci.yml) | PO decision 2026-11-21 |
| 2026-11-23 | WF-17 | CI actions are **pinned by commit SHA**, so GitHub does not auto-update them; **adding the Dependabot `github-actions` ecosystem is required before P15-04** (not created now) | PO directive 2026-11-23 |
| 2026-11-23 | WF-19 | CI (P2-14) must execute the **compiled** backend (`node backend/dist/main.js` or `start:prod`) and prove `/health/live` → 200 — Vitest misses ESM circular-import TDZ (undefined leak) while native Node ESM throws (ADR-004 finding) | PO directive 2026-11-23; new task P2-14 |
| 2026-11-23 | WF-20 | `git clean -xdf` is **forbidden** in this repository (Windows npm-workspaces junctions let it delete tracked files — P0-14 incident, 12 tracked files wiped and restored from the index); fresh-state verification = fresh temp clone + `docker compose -p <temp-name>` | PO directive 2026-11-23 (AGENTS.md rule); ADR-012 §12 |
| 2026-11-23 | **ADR-003** | Validation = Nest 12 **Standard Schema**: `@Body({ schema })` + first-party `StandardSchemaValidationPipe` (no custom ZodValidationPipe needed — PO's API guess confirmed from docs.nestjs.com); schemas live in `@sms/contracts`, `z.strictObject()` for unknown-key rejection; 422 `VALIDATION_ERROR` envelope via `exceptionFactory` (Zod 4 reports unknown keys with empty path — key extracted from message); OpenAPI generated from Zod **natively** (Zod ≥4.2 Standard JSON Schema; no converter lib); no class-validator | P0-12 spike; evidence: spike branch `spike/p0-12` (523327a, not merged), docs.nestjs.com validation+openapi chapters; full text `docs/adr/003-validation.md` |
| 2026-11-23 | **ADR-004** | DI/testing spike: **`@Inject(Token)` rule confirmed unchanged** — type-only injection "happens to work" under Vitest 5 (esbuild now emits design:paramtypes) but the rule stays (transform-dependent luck; interface params impossible via metadata; SWC/tsx divergence); Supertest e2e pattern adopted (`app.init()` + `getHttpServer()`, @types/supertest 7.2.1 locked); circular findings: const template-literal circles crash tsc (RangeError) → explicit annotations, leak `undefined` under Vitest, throw TDZ in native ESM; DI circulars → `forwardRef` or decomposition | P0-13 spike; evidence: spike branch `spike/p0-13` (a62155b, not merged), docs.nestjs.com/fundamentals/testing; full text `docs/adr/004-di-testing.md` |
| 2026-11-23 | **ADR-012** | Prisma 7 config proven (P0-14 spike): schema datasource **cannot** carry url (P1012) - URL in prisma.config.ts (MIGRATION_DATABASE_URL, sms_owner) + runtime adapter (DATABASE_URL, sms_app); .env NOT auto-loaded -> Node 24 process.loadEnvFile() in the config (no dotenv pkg); env() helper breaks CI generate -> process.env fallback; **Prisma 7.10.1 has no checkpoint/telemetry mechanism at all** (0 references in installed artifacts); forTenant() array-form works on adapter-pg (transaction-local, no leak, 50/50 concurrency clean, ~3 ms/call); **$queryRaw/$executeRaw NOT covered by $allModels extension** -> interactive tenantTransaction wrapper proven; RLS ENABLE+FORCE+policy proven incl. fail-closed and cross-tenant 42501; sequence USAGE grant gap -> P1-05; **hazard: git clean -xdf deletes TRACKED files through npm-workspaces junctions on Windows** -> ACCEPTED as WF-20: forbidden, fresh-clone verification | P0-14 spike; evidence: spike branch spike/p0-14 (6ae1b8d/f5a211e, not merged), docs.prisma.io ORM v7 tree; full text docs/adr/012-prisma-configuration.md |
| 2026-11-12 | **ADR-013 (rev. 2026-11-20)** | MVP-তে কোনো বাইরের object storage নেই (MinIO/SeaweedFS/S3 সব); ফাইল হোস্টের private ডিস্ক ফোল্ডারে; `StorageDriver` ইন্টারফেস থাকবে কিন্তু বাস্তবায়ন শুধু **local**; **S3 ড্রাইভার MVP-র বাইরে** — `S3_*` env ও signed URL সরানো হলো; requirements TRD §3.7; P6-01b বাদ | PO decision 2026-11-20 — supersedes the 2026-11-12 option-(C) choice; full text `docs/adr/013-dev-storage-without-s3-emulator.md` |
| 2026-11-12 | WF-10 | Local Postgres databases created by `init/00-roles.sh`: **`sms_dev`** and **`sms_test`**, both `OWNER sms_owner` | P0-06 PO rule: agent picks the names and records them |
| 2026-11-12 | WF-11 | All dev compose services use `restart: unless-stopped` so services come up automatically on the dev machine — **dev compose only, never a production configuration** | P0-06 PO rule |

## Progress log
| Date | Task | Commit | Notes |
|---|---|---|---|
| 2026-11-11 | P0-01 | e82a350 | Root `package.json` (workspaces), `.gitignore`, `.editorconfig`, `.npmrc` (save-exact, engine-strict); `npm install` clean, lockfile committed |
| 2026-11-11 | WF-04 | 30f1010 | `.gitattributes` (`* text=auto eol=lf`) + `git add --renormalize .`; no content changes needed |
| 2026-11-11 | P0-02 | 06a8c62 | `.nvmrc` = 24; `engines` node `>=24.19.0 <25`, npm `>=11 <12`; `npm install` passes under Node v24.22.2 / npm 11.19.1 with engine-strict |
| 2026-11-11 | P0-03 | 8e00240 | All 🔒 rows resolved into `docs/VERSIONS.lock.md` with publish dates; ✅ rows verified verbatim (nestjs 12.1.1 quartet, prisma trio 7.10.1, zod 4.6.7, tailwind 4.3.3, react-query 5.105.0, next 16.3.8); Nest-12 peer evidence for @nestjs/config, swagger, throttler, schedule, nestjs-cls; only `npm view` used |
| 2026-11-12 | P0-04 | 1daa765 | ESLint 9.39.5 flat config (type-aware off until tsconfigs exist), prettier 3.9.10, lint-staged 17.6.0, husky 9.1.7, typescript 6.0.3 — all exact from `docs/VERSIONS.lock.md`; peer check passed (typescript-eslint peers allow eslint ^9 + TS <6.1); integrity proof: bad.ts (`any` ×2, unused var) blocked by pre-commit, exit 1, no `--no-verify`; `npm audit --omit=dev` = 0 gate clean (7 moderate are dev-only); note: eslint 9.x is upstream-EOL but locked by TRD/PO; npm's `-w .` unsupported until workspaces exist, used plain root install |
| 2026-11-12 | P0-05 | 01279fe | gitleaks 8.30.1 (binary present locally; version recorded in VERSIONS.lock.md §9); `.gitleaks.toml` extends default rules; pre-commit runs documented `gitleaks git --pre-commit --staged -v` (read from this version's `--help`; old `protect` subcommand is gone) and fails loudly if binary missing; verify: fake AWS key commit blocked (rule generic-api-key, exit 1), key absent from all history (`git log -p --all` + pickaxe -S: none); P0-10 note added: CI runs pinned binary, not gitleaks-action |
| 2026-11-12 | P0-06 | 565cb8b | Compose (postgres+mailpit only, ADR-013): images pinned `postgres:18@sha256:e3d24f69…` (PG_VERSION 18.6; volume `/var/lib/postgresql` verified by image inspection) and `axllent/mailpit:v1.33.1@sha256:aef2aacc…`; all ports 127.0.0.1; `init/00-roles.sh` (LF) creates `sms_owner`/`sms_app` + DBs `sms_dev`/`sms_test` from env-only passwords; `.env.example` placeholders + `STORAGE_DRIVER=local` + `S3_*`; verify: both services healthy, Mailpit HTTP 200, sms_app rolsuper/rolbypassrls=f/f, CREATE TABLE denied (permission denied for schema public), `down -v` → roles recreated + marker gone (init re-runs) |
| 2026-11-20 | P0-06 | 45b9dd9 | ADR-013 revised (supersedes option C): **no object storage in MVP** — local disk only; docs grepped & updated (TRD §1.1/§1.2/§2/§3.5/§5/§8 + new §3.7, §11 ADR row; PRD Non-Goal 20; Schema storage_key note; Plan P6-01b removed, P6-02 local-only, P6-05 no signed URLs, P15-06/07 storage+backup; Business Spec env block + signed-URL notes; VERSIONS.lock aws-sdk rows removed); `.env.example` no `S3_*`, absolute `STORAGE_LOCAL_DIR` (231ee07); verify re-run fresh: healthy×2, Mailpit 200, f/f, CREATE TABLE denied, `down -v` → init re-runs (roles=2, marker gone) |
| 2026-11-20 | P0-06 | 87be3ca | Docs polish per PO: Business Spec storage bullet → PO's exact sentence; superseded ADR note bullet removed; `bucket`→`directory` wording (BS ×3, TRD S-10) |
| 2026-11-20 | P0-07 | 9c502f4 | `@sms/contracts`: ESM, tsc (strict, noUncheckedIndexedAccess, nodenext, declaration), exports map (types-first), 15 empty domain `index.ts` + minimal `errors`/`permissions`/`pagination` stubs; zod 4.6.7 exact in peer+dev (VERSIONS.lock version, no new packages); root `build`/`typecheck` scripts delegate to the named workspace; verify: build → dist with 19 `.d.ts`, node import smoke `PAGE_SIZES=[10,25,50,100]` OK, lint+typecheck exit 0, `dist/` already gitignored (`.gitignore:5`); no workspace-ordering issue encountered (root delegates by name) |
| 2026-11-20 | P0-08 | b2269b7 | Lock addition first (`1527eb8`): rxjs 7.8.2 + reflect-metadata 0.2.2 (Nest 12 peers `^7.1.0` / `^0.1.12 \|\| ^0.2.0`, resolved with the P0-03 method). Hand-scaffolded backend (no generator): ESM, Nest 12.1.1 exact, @nestjs/cli 12.0.11 + typescript 6.0.3 + vitest 5.0.5 from the lock; tsconfig per TRD §3.1 (decorators on, nodenext); `@Inject(Token)` DI demonstrated (HealthController→HealthService); `GET /health/live` → 200 `{"status":"ok"}` on :4000 (no envelope/validation — P2); verify: build 0, dev server 200 via curl, vitest 1/1 (Test.createTestingModule), root typecheck now covers contracts+backend (exit 0), lint exit 0, dist/tsbuildinfo ignored; root `typecheck` extended to backend in the same commit |
| 2026-11-20 | P0-09 | 8203742 | Lock additions first (`f773f9c`): @types/node 24.19.2, @types/react(-dom) 19.3.0, eslint-plugin-react-hooks 7.1.1, @next/eslint-plugin-next 16.3.8 (peer evidence for ESLint 9/10 in WF-08-REC). Hand-scaffolded frontend (no generator): next 16.3.8 + react(-dom) 19.2.9 + tailwindcss/@tailwindcss/postcss 4.3.3 exact; minimal app shell (layout lang=bn, page, tokens.css `@import "tailwindcss"` only); next.config.ts = transpilePackages @sms/contracts + telemetry off (WF-12); contracts wiring proven via type-checked `src/lib/contracts-smoke.ts` (imports PAGE_SIZES/PageSize); eslint: 3 minimal plugins wired, no eslint-config-next (WF-13), `no-html-link-for-pages` pointed at app dir; root build chain = contracts→backend→frontend; `next-env.d.ts` gitignored per Next 16 docs. Verify: root build exit 0 (Turbopack, static / + /_not-found), dev server HEAD / → 200, lint 0, typecheck (contracts+backend+frontend) 0, .next/next-env ignored; **audit --omit=dev FAILS (1 critical next, 2 high multer — Blockers row, PO decision before P0-10)** |
| 2026-11-20 | P0-09 | 0d017e8 | ADR-014 accepted (option A): evidence first (audit JSON: next critical 16.0.0–16.4.4 → fix 16.4.6; platform-express/multer high → fix 12.5.1; publish dates next 2026-11-09, nest 2026-11-16 → **security exception to 14-day rule logged in WF-14**); release notes reviewed — no breaking changes; peers verified (next@16.4.6 react `^19.0.0`; common@12.5.1 rxjs/reflect-metadata unchanged; cli peers optional); `.gitleaksignore` retired (GHSA text removed from plan; raw advisory IDs kept out of repo text — gitleaks FP policy, reproducible via `npm audit`) |
| 2026-11-20 | P0-09 | 92d6a39 | Security bumps installed exact: next 16.4.6, Nest quartet 12.5.1 (lockstep). Verify: `npm ls next @nestjs/core @nestjs/common react` → single deduped copies; `npm audit signatures` exit 0 (131 verified attestations); `npm audit --omit=dev --audit-level=high` → **0 vulnerabilities, exit 0**; root build/lint/typecheck exit 0; backend vitest 1/1; dev servers: backend :4000 → 200 `{"status":"ok"}`, frontend :3000 → HEAD 200 |
| 2026-11-20 | P0-10 | ecc0613 | `.github/workflows/ci.yml` written (11 jobs per TRD §10): install / lint / typecheck / unit (backend vitest; FE unit from P4-02) / build (root chain) / **audit** (`--omit=dev --audit-level=high`) / **secrets** (pinned gitleaks 8.30.1 binary from official release tarball — NOT gitleaks-action; full-history `gitleaks git .`) + labelled stubs (contracts-consistency→P1-02, integration→P1-07/08, e2e→P4-07/P15-03, image-scan→P15-06); Node 24 via `.nvmrc`; actions tag-pinned (SHA-pinning deferred to P15 hardening). **Not ticked:** Verify "green on a dummy PR" blocked — no git remote (Blockers row) |
| 2026-11-21 | P0-10 | 01743e1 | Remediation per PO: push trigger -> main (WF-15); all uses: pinned to full commit SHAs verified via git ls-remote + GitHub API (actions/checkout@11d5960a... = tag v4; actions/setup-node@49933ea5... = tag v4), original tag in a comment; workflow-level permissions: contents: read (no job needs more); gitleaks tarball verified against the official gitleaks_8.30.1_checksums.txt (551f6fc8... = linux_x64) before extraction; PO pushes main and shares run results - P0-10 tick deferred until then (6074e6e) |
| 2026-11-23 | P0-10 | — | Verify complete - main run and PR run both green (PO-reported; agent cannot view GitHub). CI executed on main push and a dummy PR after the dependency-order fix; all jobs green. Blocker cleared |
| 2026-11-23 | P0-11 | f2f131b | README rewritten: prerequisites (Node 24/.nvmrc, Docker Desktop), quickstart in **PowerShell + bash variants** (`Copy-Item` vs `cp`), compose (postgres+mailpit, ADR-013 note), `npm ci`/build, both dev servers + Mailpit UI, PowerShell `curl`-alias note (use `curl.exe`), CI-parity checks, "Not implemented yet" list with real task IDs (migrations P1-01/03/04, grants P1-05, seed P1-10, admin:create P3-14), repo layout, troubleshooting (engine down / busy ports / EBADENGINE), docs+AGENTS pointers. **Verified in a fresh temp clone** (`git clone` outside repo, README followed verbatim): env copy, compose up healthy×2, `npm ci`, build 0, backend `/health/live` 200 `{"status":"ok"}`, frontend HEAD 200, Mailpit 200; temp dir removed; main dev stack restored (fresh volume → init re-ran, roles=2) |
| 2026-11-23 | P0-12 | 523327a | Spike on branch spike/p0-12 (not merged): @Body({ schema }) + StandardSchemaValidationPipe (first-party @nestjs/common) confirmed from docs.nestjs.com; demo endpoint POST /spike/echo with sampleEchoSchema (z.strictObject) imported from @sms/contracts; 422 VALIDATION_ERROR envelope via exceptionFactory (Zod 4 unknown-key issue has empty path - key extracted from message); POST default 201 -> @HttpCode(200); OpenAPI from Zod native (no converter, no new deps beyond lock: @nestjs/swagger 12.0.5, @types/node 24.19.2 on spike branch); tests 5/5 (valid 200, unknown key 422+fieldErrors, invalid values 422, api-json native schema), lint/typecheck/build 0; main receives ADR-003 + plan only |
| 2026-11-23 | P0-13 | a62155b | Spike on branch spike/p0-13 (not merged): unit DI via @Inject(string token) green; e2e via supertest 7.3.1 (import request from supertest OK in ESM; @types/supertest 7.2.1 locked f64241e) over app.init()+getHttpServer() green; docs.nestjs.com confirms Vitest as default runner, no transformer packages; NEGATIVE probe: type-only injection (no @Inject) silently WORKS under Vitest 5 (esbuild emits design:paramtypes) - rule @Inject(Token) retained (transform-dependent, interface params impossible) - no rule change proposed; circular findings: const template-literal circle crashes tsc (RangeError) -> explicit : string annotations, leaks undefined under Vitest transform, TDZ ReferenceError in native ESM (node -e on dist), forwardRef for DI circles; lint/typecheck/test/build all 0 on spike branch |
| 2026-11-23 | P0-14 | 6ae1b8d | Spike on branch spike/p0-14 (not merged): Prisma trio 7.10.1 exact installed, prisma --version proven; schema datasource url FORBIDDEN in v7 (P1012) -> prisma.config.ts (MIGRATION_DATABASE_URL) + PrismaPg adapter (DATABASE_URL, pool max 5); .env not auto-loaded -> process.loadEnvFile() (no dotenv); CHECKPOINT_DISABLE nonexistent in 7.10.1 (0 refs, nothing to disable); generator prisma-client esm outputs to src/generated/prisma (gitignored, check-ignore proven); generate works without DB URL and with model-less schema; proofs via dist runner: sms_owner/sms_app connections, set_config in-tx visible + empty after (no leak), RLS school-A/B isolation, cross-tenant update/delete 0, no-context 0 rows fail-closed, cross-INSERT P2039, rolsuper/rolbypassrls false, model findMany/create via extension, $queryRaw NOT covered by $allModels -> interactive tenantTransaction wrapper proven (setting+rows tenant-scoped), 50/50 concurrency ok pool max 5, array-form 3139ms vs interactive 2958ms per 1000; fresh-state: git clean -xdf DELETED 12 tracked files via node_modules junctions (restored from index) -> proposal: forbid git clean -xdf, use fresh-clone verify; generate ordering needed before backend typecheck/build/CI (implemented in backend.typecheck script on spike branch, proposed for P1-01) |
| 2026-11-23 | P1-01 | 5ce8732 | Prisma bootstrap per ADR-012: backend/prisma.config.ts (process.loadEnvFile, datasource.url = MIGRATION_DATABASE_URL with optional SHADOW_DATABASE_URL), schema.prisma (generator prisma-client esm + datasource WITHOUT url - P1012 proven), migration 20261123000000 (btree_gist + pg_trgm trusted extensions, app schema, current_school_id/current_user_id/platform_mode/set_updated_at/deny_mutation, GRANT USAGE ON SCHEMA app); @types/pg 8.23.1 locked; deps exact on main. Verify: throwaway DB p014_verify -> migrate deploy OK -> extensions+5 functions present -> sms_app: current_school_id() NULL without context, set_config(valid uuid) then returns it, EXECUTE granted -> dropped; uuidv7() proven (PG 18 release notes + SELECT uuidv7() on 18.6); trusted extensions proven (PG 18 docs btree-gist/pgtrgm); root typecheck/test/build 0; next_number moved to P1-04 (needs number_sequences) |
| 2026-11-23 | P1-01 | 69451ce | CI audit-gate fix follow-up: `prisma` CLI moved to devDependencies (prod deps had it from the P1-01 install); root chain re-verified (typecheck/test/build 0). REMAINING blocker: `effect <=3.22.0` ReDoS advisory is prod-reachable because `@prisma/client@7.10.1` declares an OPTIONAL peer `prisma: "*"` and `@prisma/config@7.10.1` pins `effect: 3.20.0` exactly (no newer Prisma 7.x exists; 8.0-RC rejected) - Blockers row raised with options (A overrides effect 3.22.5 / B gate exception / C wait), recommendation A, PO decision pending |
| 2026-11-21 | WF-16 | Per-job self-contained contracts build: any job reading @sms/contracts types (typecheck now; integration/e2e when wired) runs `npm run build -w @sms/contracts` itself — no cross-job artifact/cache passing (simplest, hermetic, no stale-artifact risk). Proven dist-independent (2026-11-21, run with `packages/contracts/dist` deleted): root `lint` and backend `test`. Root `test` script added (`npm run test -w backend`) | CI failure: typecheck job TS2307 on fresh checkout — dist is gitignored, ordering existed only in the root build chain |
| 2026-11-21 | P0-10 | c356275 | Root `typecheck` now self-builds contracts first; root `test` script added; ci.yml typecheck job self-builds contracts (WF-16); integration/e2e stubs annotated. **Fresh-state proof** (after `git clean -xdf -e .env` + `npm ci`): dry-run list reviewed; lint 0 (no dist), typecheck 0 — frontend passed with **no** `next-env.d.ts` and **no** `.next/` (include entries optional on fresh clone; regenerate on next build/dev), test 1/1, build 0, tree clean |

---

## P0 — Repository, toolchain, verification spikes
- [x] **P0-01** Init git repo, root `package.json` (workspaces `packages/*`, `backend`, `frontend`), `.gitignore` (env, generated Prisma, storage-private, dist, .next), `.editorconfig`, `.npmrc` (`save-exact=true`, `engine-strict=true`). *Verify:* `git status` clean after `npm install`. — ✅ 2026-11-11 e82a350
- [x] **P0-02** Add `.nvmrc` = Node 24 and `engines`. *Verify:* `node -v` major 24; CI will enforce. — ✅ 2026-11-11 06a8c62
- [x] **P0-03** Resolve all 🔒 versions from TRD §1 using `npm view <pkg> version` (inside the allowed range only); write `docs/VERSIONS.lock.md` (name, exact version, date). *Verify:* every ✅ row matches TRD exactly; Prisma trio all `7.10.1`. — ✅ 2026-11-11 8e00240
- [x] **P0-04** Root ESLint 9 flat config + `typescript-eslint` + Prettier + `lint-staged` + `husky` pre-commit. *Verify:* intentionally bad file fails commit. — ✅ 2026-11-12 1daa765
- [x] **P0-05** Add `gitleaks` pre-commit/CI config + `.gitleaks.toml`. *Verify:* a fake AWS key in a temp file is blocked. — ✅ 2026-11-12 01279fe
- [x] **P0-06** `docker-compose.yml`: `postgres:18` (named volume at the PG18 path, `pg_isready` healthcheck, `init/00-roles.sh` creating `sms_owner`/`sms_app` + dev & test DBs) and `mailpit`; images pinned `tag@sha256`; ports bound to `127.0.0.1`; `.env.example` with placeholders, `STORAGE_DRIVER=local` and absolute `STORAGE_LOCAL_DIR`. **No object storage in MVP (ADR-013).** *Verify:* `docker compose up -d` healthy; Mailpit UI :8025; `sms_app` role checks (`rolsuper`/`rolbypassrls` false, `CREATE TABLE` denied); init re-runs after `down -v`. — ✅ 2026-11-12 565cb8b
- [x] **P0-07** Create `packages/contracts` (ESM, `tsc` build, exports map, empty domain folders, `errors`, `permissions`, `pagination` stubs). *Verify:* `npm run build -w @sms/contracts` emits `dist` with types. — ✅ 2026-11-20 9c502f4
- [x] **P0-08** Scaffold `backend/` with NestJS 12 **ESM + Vitest** (via `nest new` ESM option or manual), pinned to 12.1.1; set tsconfig per TRD §3.1; health endpoint `GET /health/live`. *Verify:* `npm run start:dev` serves 200; `npm test` runs. — ✅ 2026-11-20 b2269b7
- [x] **P0-09** Scaffold `frontend/` Next.js 16.3.x (App Router, TS, Tailwind 4, Turbopack, `src/` dir, no default CSS/fonts clutter); remove demo content. *Verify:* `npm run build -w frontend` passes. — ✅ 2026-11-20 8203742
- [x] **P0-10** GitHub Actions `ci.yml` with jobs from TRD §10 (stub jobs allowed where code doesn't exist yet). *Verify:* green on a dummy PR. **Note (P0-05/WF):** the secrets job runs the pinned **gitleaks binary** (version in `docs/VERSIONS.lock.md` §9) — **not** `gitleaks-action`. — ✅ 2026-11-23 ecc0613+c356275 (green runs **PO-reported**: `main` push run + dummy PR run both green)
- [ ] **P0-11** Root `README.md` setup section (copy from Business Spec §16, updated for workspaces/compose/NestJS). *Verify:* a clean clone follows it successfully.
- [x] **P0-12** **Spike — Nest 12 + Zod:** prove `@Body({ schema })` with the Standard Schema pipe, Zod `.strict()` error mapping to `fieldErrors`, and OpenAPI generation from Zod. Record result + chosen approach in `docs/adr/003-validation.md`. *Verify:* a demo endpoint returns the standard error envelope on invalid input. — ✅ 2026-11-23 (ADR-003; spike branch `spike/p0-12` 523327a, not merged)
- [x] **P0-13** **Spike — DI under Vitest:** prove `@Inject(Token)` injection works in unit tests and e2e (Supertest) with ESM `.js` imports. Record in ADR. *Verify:* sample service test passes. — ✅ 2026-11-23 (ADR-004; spike branch `spike/p0-13` a62155b, not merged)
- [x] **P0-14** **Spike — Prisma 7 + NestJS ESM + adapter-pg:** generate client to `src/generated/prisma`, connect as `sms_app`, run a trivial query inside the tenant extension pattern (TRD §3.4). Record config in ADR-012. *Verify:* `SELECT current_setting('app.current_school_id', true)` inside the wrapped call returns the set value. — ✅ 2026-11-23 (ADR-012 updated; spike branch `spike/p0-14` 6ae1b8d, not merged)

## P1 — Database foundation & RLS
- [x] **P1-01** `prisma.config.ts` + `schema.prisma` datasource/generator; first migration enabling extensions (`btree_gist`, `pg_trgm`), `app` schema, functions (`current_school_id/user_id/platform_mode`, `set_updated_at`, `deny_mutation`). *Verify:* `migrate deploy` on an empty DB succeeds. — ✅ 2026-11-23 5ce8732 (`next_number` moved to P1-04 — needs `number_sequences`; ADR-012)
- [ ] **P1-01b** Wire `prisma generate` ordering per ADR-012 §11 (fresh checkouts have no gitignored `src/generated/prisma`): backend `typecheck`/`build` scripts and ci.yml `typecheck`/`unit`/`build` jobs run `prisma generate` first. *Verify:* fresh clone → typecheck/build pass; deliberately prove the failure without generate.
- [ ] **P1-02** Enums from `05_Schema.md` §1 (+ mirrored in contracts). *Verify:* contract/Prisma enum consistency test passes.
- [ ] **P1-03** Models: `users`, `password_credentials`, `oauth_accounts`, `auth_sessions`, `email_verification_otps`, `password_reset_tokens`, `oauth_flow_states`, `user_totp_credentials`, `user_recovery_codes` with constraints/indexes. *Verify:* migration applies; constraint tests (one active OTP/user).
- [ ] **P1-04** Models: `schools`, `school_settings`, `school_memberships`, `user_invitations`, `number_sequences` (+ composite uniques). Migration also adds `app.next_number()` (moved from P1-01 — needs `number_sequences`; ADR-012). *Verify:* migration applies.
- [ ] **P1-05** Roles/grants SQL (`sms_app`, REVOKEs) as migration; `init/00-roles.sql` for local. *Verify:* `sms_app` cannot `DROP TABLE`, `UPDATE audit_logs` (once exists).
- [ ] **P1-06** Models: `audit_logs` (+ immutability trigger), `idempotency_keys`, `report_exports`. *Verify:* UPDATE/DELETE on `audit_logs` fails for both roles.
- [ ] **P1-07** RLS SQL for all tenant tables created so far + special policies (§2.3). Reusable SQL helper to apply standard policy to a table name. *Verify:* RLS test suite (§2.4 items 1–3) passes.
- [ ] **P1-08** `PrismaService` + `forTenant()` extension + `tenantTransaction()` helper; unit/integration tests for context set/clear and fail-closed behaviour. *Verify:* no context ⇒ 0 rows; ctx A cannot read B.
- [ ] **P1-08b** ESLint restriction (ADR-012): `$queryRaw`/`$executeRaw`/`$queryRawUnsafe`/`$executeRawUnsafe` allowed only in `backend/src/database/tenant-raw.ts` (no-restricted-syntax or equivalent); a test fails when any other file uses them. *Verify:* deliberate violation elsewhere fails lint; guard test passes.
- [ ] **P1-09** CI job `schema-drift` + allow-list file `docs/DATABASE.md` (custom objects). *Verify:* job passes; adding an unlisted index fails it.
- [ ] **P1-10** Seed script scaffolding (`db:seed`, refuses in production) with two tenants + Super Admin. *Verify:* seed idempotent; second run no-ops.

## P2 — Backend core infrastructure
- [ ] **P2-01** Config module: Zod env schema (TRD §8), fail-fast boot, `.env.example`. *Verify:* missing var ⇒ process exits with clear message.
- [ ] **P2-02** Pino logging with redaction + request-id middleware + `X-Request-Id`. *Verify:* log snapshot test shows no cookie/authorization/password.
- [ ] **P2-03** Security middleware: Helmet, body-size limit, cookie-parser, CORS allowlist. *Verify:* disallowed origin gets no ACAO header; headers snapshot.
- [ ] **P2-04** `AppError` + error codes (contracts) + `AllExceptionsFilter` + response envelope interceptor. *Verify:* unit tests for each status mapping; no stack in prod mode. **Note (P0-12 spike):** unknown-key errors arrive with the key inside the message and an EMPTY path (Zod 4) — the pipe extracts it (see ADR-003); a pinned test must lock this behavior, and Zod's error messages/locale must not be changed while it works this way.
- [ ] **P2-05** Pagination helper + `PageQuerySchema` + sort-allowlist + LIKE-escape util + cursor sign/verify. *Verify:* unit tests incl. malformed/forged cursor.
- [ ] **P2-06** Request context (`nestjs-cls`) + decorators `@Public`, `@CurrentUser`, `@CurrentTenant`, `@RequirePermission`, `@Idempotent`, `@Audit`. *Verify:* decorator metadata tests.
- [ ] **P2-07** `ThrottlerModule` with named limits (TRD §3.6) + `Retry-After`. *Verify:* 11th login attempt ⇒ 429.
- [ ] **P2-08** Idempotency interceptor + `idempotency_keys` repo. *Verify:* same key+payload replays; different payload ⇒ 409; concurrent duplicates execute once.
- [ ] **P2-09** `AuditService.record()` + `@Audit` interceptor. *Verify:* event row created with context; PII-free summary asserted.
- [ ] **P2-10** Health: `/health/live`, `/health/ready` (DB ping, no details). *Verify:* DB down ⇒ 503 generic.
- [ ] **P2-11** OpenAPI setup (dev-only `/api/docs`, CI export to `docs/openapi.json`). *Verify:* spec includes error envelope + pagination components.
- [ ] **P2-12** Global route-security test: enumerate all routes; each is `@Public()` or has Session+Tenant+Permission guards. *Verify:* adding an unguarded route fails the test.
- [ ] **P2-13** Scheduler module + `app.purge_expired()` cron with advisory lock. *Verify:* expired
- [ ] **P2-14** CI runs the compiled output for real: `node backend/dist/main.js` (or `start:prod`) and proves `/health/live` → 200. *Verify:* CI job green. **Rationale (ADR-004):** Vitest does not catch ESM circular-import TDZ (`undefined` leaks instead); native Node ESM throws — the compiled artifact is the only honest target. rows removed in integration test.

## P3 — Authentication (backend)
- [ ] **P3-01** Contracts: auth schemas (register, login, verify, resend, forgot, reset, me) + error codes. *Verify:* contract unit tests.
- [ ] **P3-02** `MailService` (nodemailer; Mailpit in dev; test double in tests) + templates (OTP, reset, invite, password-changed) in `bn`/`en`. *Verify:* email captured in Mailpit; no OTP in logs.
- [ ] **P3-03** Password service (Argon2id, policy, common-password list, dummy verify, rehash). *Verify:* unit tests incl. timing-shape test and policy cases.
- [ ] **P3-04** OTP service (generate, HMAC, expiry, attempts, cooldown, single active, invalidate on resend). *Verify:* all §4.2 cases covered by tests.
- [ ] **P3-05** Session service (create, hash, validate, slide, rotate, revoke one/all, reauth marker, CSRF secret). *Verify:* revoked/idle/absolute expiry tests.
- [ ] **P3-06** `SessionGuard`, `CsrfGuard`, `VerifiedEmailGuard`, `GET /auth/csrf`. *Verify:* missing/invalid CSRF ⇒ 403; GET never mutates.
- [ ] **P3-07** `POST /auth/register` — one transaction creating user, credential, school (`pending`), settings, membership, default grading scale, OTP; send email after commit; generic response. *Verify:* existing-email path indistinguishable (status/body/timing within tolerance).
- [ ] **P3-08** `POST /auth/verify-email` + `POST /auth/resend-verification`. *Verify:* expired/used/locked/cooldown cases; success auto-creates session.
- [ ] **P3-09** `POST /auth/login`, `POST /auth/logout`, `GET /auth/me` (user, memberships, permissions). *Verify:* generic 401; unverified path; logout revokes server-side.
- [ ] **P3-10** `POST /auth/forgot-password`, `POST /auth/reset-password` (+ revoke all sessions + notification email). *Verify:* token single-use; sessions dead after reset.
- [ ] **P3-11** Google OIDC (`GET /auth/google`, `/callback`) with PKCE/state/nonce and linking rules. *Verify:* tampered state/nonce rejected; unverified Google email rejected; no auto-merge into unverified account.
- [ ] **P3-12** Session management API: list, revoke one, revoke all others; password change endpoint (requires current password; revokes others). *Verify:* tests.
- [ ] **P3-13** Auth abuse tests: rate limits, enumeration parity, OTP brute force, CSRF, cookie flags, CORS credentialed foreign origin. *Verify:* Business Spec §5.3 tests 3–5, 8, 9, 13 pass.
- [ ] **P3-14** Super Admin bootstrap CLI `admin:create` + TOTP enrol/verify (if D-4 = yes). *Verify:* cannot be created via any HTTP route.

## P4 — Frontend foundation & auth UI
- [ ] **P4-01** `tokens.css` + theme cookie/no-flash script + fonts (`next/font`) per UI Spec. *Verify:* light/dark render; contrast unit test of token pairs.
- [ ] **P4-02** `ui/` primitives batch 1: Button, TextField, PasswordField, Checkbox, Select, Label, FormField, Alert. *Verify:* Storybook-less component tests for all states + axe.
- [ ] **P4-03** `ui/` batch 2: Dialog/ConfirmDialog, Toast (sonner), Skeleton, EmptyState, ErrorState, Tabs, StatusBadge, Avatar. *Verify:* focus-trap and Esc tests.
- [ ] **P4-04** i18n setup (`next-intl`, `bn` default, `en`), message-key lint (no literals). *Verify:* switching locale updates UI; missing key fails test.
- [ ] **P4-05** API client (CSRF, idempotency reuse, envelope, `ApiError`, global mapping) + `['me']` query + route `proxy.ts` guard. *Verify:* MSW tests for each mapping row in AppFlow §1.3.
- [ ] **P4-06** App shell: Topbar, Sidebar (permission-aware), school switcher, theme toggle, skip link, idle-timeout modal. *Verify:* keyboard nav test; mobile drawer.
- [ ] **P4-07** `/register` + `/verify-email` (OtpInput) + `/login` + Google button. *Verify:* Playwright: register → OTP (Mailpit API) → dashboard.
- [ ] **P4-08** `/forgot-password`, `/reset-password`, `/auth/error`, `/select-school`, `/no-school`, `/suspended`, `/403`, `/404`, `/500`. *Verify:* Playwright for reset flow; token stripped from URL.
- [ ] **P4-09** `/app/profile` (password change, sessions list/revoke, language, theme). *Verify:* e2e.

## P5 — Tenants, users, memberships
- [ ] **P5-01** Contracts + repo/service/controller: schools (`GET/PATCH /schools/current`), settings (`GET/PATCH` with version). *Verify:* tenant + permission tests.
- [ ] **P5-02** `TenantGuard` + active school selection API (`POST /auth/active-school`) + suspended-school denial + membership cache-free checks. *Verify:* suspended school ⇒ 403 + sessions revoked.
- [ ] **P5-03** Users list (paginated/search/filter/sort) `GET /users`. *Verify:* pagination contract tests.
- [ ] **P5-04** Invitations: create/resend/revoke/accept (`app.find_invitation`), email, rules (no self-escalation, last-admin guard). *Verify:* expired/used/mismatch cases.
- [ ] **P5-05** Role change / suspend / reactivate / remove (+ re-auth requirement, session revoke, audit). *Verify:* Business Spec §11 User/role criteria.
- [ ] **P5-06** Tenant-isolation integration suite v1 (all endpoints so far) wired into CI as a required job. *Verify:* intentionally leaking query is caught.
- [ ] **P5-07** FE: `/app/settings`, `/app/users` (list, invite dialog, role change with re-auth, suspend), `/accept-invite`. *Verify:* Playwright incl. blocked self-escalation.

## P6 — Files (backend + FE component)
- [ ] **P6-01** Contracts + models `file_assets`, `file_asset_variants` + RLS. *Verify:* RLS suite.
- [ ] **P6-02** `StorageDriver` interface + local (private dir) driver **only** (ADR-013; no S3 in MVP). *Verify:* contract tests against the local driver (path traversal, boot validation).
- [ ] **P6-03** Upload endpoint: streaming limit, temp file, magic-byte detection, allowlist, size/pixel limits, status machine, rate limit, quota. *Verify:* renamed `.exe`/SVG/HTML/oversized/corrupt/zip-bomb-ish files rejected with 413/415/422.
- [ ] **P6-04** Image pipeline (`sharp`): orient, strip EXIF/GPS, resize, WebP/JPEG, variants. *Verify:* output has no EXIF/GPS; dimensions bounded.
- [ ] **P6-05** Authorised download/preview **streamed via the API** (no direct or signed URLs — ADR-013) + `nosniff`/`attachment` headers; delete; audit events. *Verify:* cross-tenant ID ⇒ 404; guessed key impossible; path traversal blocked.
- [ ] **P6-06** Orphan/expired cleanup cron + metadata/storage consistency on failures. *Verify:* forced failure leaves no orphan.
- [ ] **P6-07** FE `FileDropzone` (state machine §6 of AppFlow) with `browser-image-compression` + progress/cancel/retry. *Verify:* component tests for every state; Playwright upload (dev runs against `STORAGE_DRIVER=local`, ADR-013).

## P7 — Academic structure
- [ ] **P7-01** Models + RLS: `academic_years`, `classes`, `sections`, `subjects`, `class_subjects`. *Verify:* overlap/current-year constraints tested.
- [ ] **P7-02** CRUD APIs + deactivate-not-delete + referenced-record protection + set-current-year. *Verify:* Business Spec §11 + tenant/permission tests.
- [ ] **P7-03** FE four small screens with dialogs. *Verify:* e2e create → deactivate; delete hidden when referenced.

## P8 — Students, teachers, admissions, promotion
- [ ] **P8-01** Models + RLS: `students`, `guardians`, `student_guardians`, `student_enrollments`, `teachers`, `teacher_assignments` (+ trigram indexes). *Verify:* constraint tests (one active enrollment/year, one primary guardian).
- [ ] **P8-02** `number_sequences` student-code generation (D-9 format). *Verify:* concurrent creates produce unique codes.
- [ ] **P8-03** Students API: list (search/filter/sort/page), detail, create (with guardians + enrollment), update (version), deactivate; duplicate-suspect detection endpoint. *Verify:* search+filter+sort+page combined test; teacher scope restricted to assignments.
- [ ] **P8-04** Photo link endpoints (`POST /students/:id/photo`, teachers). *Verify:* cross-tenant file rejected.
- [ ] **P8-05** Teachers API + assignments API. *Verify:* assignments gate teacher access in a test.
- [ ] **P8-06** Admissions API + status machine + approve-to-student transaction. *Verify:* illegal transitions ⇒ 409; approval atomic.
- [ ] **P8-07** Promotion preview + execute (single transaction, idempotent, per-student results, history preserved). *Verify:* repeat with same key ⇒ no duplicates; failure rolls back all.
- [ ] **P8-08** FE students list/new/edit/detail (+duplicate dialog, guardians, photo). *Verify:* Playwright; URL state survives refresh.
- [ ] **P8-09** FE teachers list/new/detail + assignments tab. *Verify:* e2e.
- [ ] **P8-10** FE admissions list/detail/approve + promotions wizard. *Verify:* e2e preview → execute → results.
- [ ] **P8-11** *(optional, only if PO enables)* Student CSV import preview/confirm. *Verify:* row-wise errors; limits; audit.

## P9 — Attendance
- [ ] **P9-01** Models + RLS: `attendance_sessions`, `attendance_records` (+ unique constraints). *Verify:* duplicate session/record blocked at DB.
- [ ] **P9-02** APIs: create/open session, bulk upsert records, finalize, reopen (admin, reason), list, summary. *Verify:* edit-window rules (D-5); teacher scope; edits after finalize audited.
- [ ] **P9-03** Summary/percentage service (cancelled-session policy from settings). *Verify:* deterministic unit tests.
- [ ] **P9-04** FE `/app/attendance` list + `/take` (mark-all-present, live counts, 44 px targets, retry banner) + session detail. *Verify:* Playwright on a 360 px viewport; <60 s flow timing logged.

## P10 — Fees & payments
- [ ] **P10-01** Models + RLS: fee types/structures/invoices/payments/allocations + `invoice_balances` view + CHECKs + REVOKE DELETE. *Verify:* constraint tests (discount≤due, verifier rule, delete denied).
- [ ] **P10-02** Fee setup + invoice CRUD/generate-for-class (preview + idempotent) + void. *Verify:* regenerate ⇒ no duplicates.
- [ ] **P10-03** Receipt/invoice numbering via `next_number`. *Verify:* concurrency test.
- [ ] **P10-04** Record payment (idempotent) + verify/reject (segregation, setting override) + allocation on verify (row locks) + void/reversal. *Verify:* balances correct across partial/over/void sequences; unauthorised verify ⇒ 403.
- [ ] **P10-05** Lists with filters (invoices, payments) incl. server-computed outstanding. *Verify:* totals match detail rows.
- [ ] **P10-06** Audit coverage for all finance actions. *Verify:* Business Spec §5.3 test 10.
- [ ] **P10-07** FE fee setup, invoices list/detail, payments list/detail with state-based actions + printable receipt. *Verify:* e2e record → verify → balance update; print stylesheet snapshot.

## P11 — Exams & results
- [ ] **P11-01** Models + RLS: grading scales/bands, exams, exam_subjects, exam_marks (+trigger), exam_results, result_corrections. *Verify:* band-overlap exclusion; marks>max rejected by DB.
- [ ] **P11-02** Exam CRUD + status machine; grading-scale management. *Verify:* illegal transitions rejected.
- [ ] **P11-03** Marks entry (bulk/row, version, teacher assignment scope, absent/withheld). *Verify:* scope + validation tests.
- [ ] **P11-04** Result calculation service (deterministic, rounding policy, snapshot) + preview + publish. *Verify:* golden-file calculation tests.
- [ ] **P11-05** Published-result correction workflow (reason, old→new, audit, recalc). *Verify:* direct edit after publish impossible.
- [ ] **P11-06** Results list API. *Verify:* pagination/filter/sort tests.
- [ ] **P11-07** FE exams list/detail, marks grid (keyboard nav, autosave, conflicts), results list, publish/correct dialogs. *Verify:* e2e.

## P12 — Notices, dashboard, audit viewer
- [ ] **P12-01** Models + RLS: notices, notice_audience, notice_reads. *Verify:* RLS suite.
- [ ] **P12-02** Notice CRUD/publish/schedule + `GET /notices/feed` (cursor, audience authorization) + attachments via files. *Verify:* cursor stability with identical timestamps; no unauthorised item ever returned.
- [ ] **P12-03** `GET /dashboard/summary` (aggregate, role-aware) + `GET /dashboard/activity` (cursor). *Verify:* teacher can't see finance numbers.
- [ ] **P12-04** `GET /audit-logs` cursor + filters; access audited. *Verify:* scope tests; teacher sees only own actions.
- [ ] **P12-05** FE reusable `InfiniteFeed` (IntersectionObserver + Load more + end/error/retry + dedupe + windowing). *Verify:* tests for rapid scroll, retry keeps items, filter reset.
- [ ] **P12-06** FE notices feed/composer, dashboard, audit-logs page. *Verify:* e2e.

## P13 — Reports & exports
- [ ] **P13-01** Report queries (students, attendance summary, fee collection/outstanding, results summary) with filters; totals reconcile with detail. *Verify:* consistency tests.
- [ ] **P13-02** CSV exporter (formula-injection prefix, BOM, locale-neutral values, row limit, streaming) + `report_exports` + audit + idempotent create. *Verify:* hostile cell values neutralised; limit enforced; unauthorised export blocked.
- [ ] **P13-03** FE reports page (preview, filters, export confirm, history). *Verify:* e2e.

## P14 — Platform administration
- [ ] **P14-01** Platform APIs: list/approve/suspend/archive schools; users search; cross-tenant audit feed; support mode (read-only RLS policies, banner header) — all audited. *Verify:* support mode cannot write tenant data; suspension revokes sessions.
- [ ] **P14-02** FE `/platform/*` pages. *Verify:* e2e with Super Admin; blocked for others.

## P15 — Hardening, QA, release
- [ ] **P15-01** Full Business Spec §5.3 security acceptance suite + TRD S-01…S-20 mapping table in `docs/SECURITY.md`. *Verify:* all pass.
- [ ] **P15-02** Role/permission matrix test generated from `ROLE_PERMISSIONS` × all endpoints. *Verify:* matrix green.
- [ ] **P15-03** Playwright critical journeys (register→verify→setup→student→attendance→invoice→payment→verify→exam→publish→notice→export) + axe on every screen. *Verify:* zero serious/critical a11y violations.
- [ ] **P15-04** OWASP ZAP baseline on staging; Trivy; `npm audit` gate; dependency review. *Verify:* no High/Critical open.
- [ ] **P15-05** Performance check: 10k students seed; list p95 ≤ 300 ms; add/adjust indexes. *Verify:* k6 report saved.
- [ ] **P15-06** Dockerfiles (non-root, minimal) for both apps; production config checklist (HTTPS, cookies, CORS, proxy trust, topology ADR-010, **storage dir on a persistent volume/disk with boot validation — ADR-013 §3.7**). *Verify:* staging stack boots from images.
- [ ] **P15-07** Backup/restore rehearsal + runbook (`docs/RUNBOOK.md`: migrations, rollback, secret rotation, incident steps; **backup covers database and the storage directory together — ADR-013 §3.7**). *Verify:* restore into clean DB; app boots.
- [ ] **P15-08** Final docs: `API.md` (from OpenAPI), `DATABASE.md`, `SECURITY.md`, `TEST-PLAN.md`, known limitations. *Verify:* Business Spec §15 deliverables checklist complete.
- [ ] **P15-09** Staging UAT sign-off and release checklist; tag `v1.0.0`. *Verify:* PO approval recorded in Decisions log.
