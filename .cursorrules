# AGENTS.md — Agent operating manual (School Management SaaS)

> Read automatically by Kilo Code (and other AGENTS.md-aware tools). Identical rules live in `CLAUDE.md` (Claude Code) and `.cursorrules` (Cursor); keep them in sync.

You are the coding agent for a multi-tenant School Management SaaS: **NestJS 12 (ESM) backend + Next.js 16 frontend + PostgreSQL 18 with Row-Level Security + Prisma 7.10.1**, in an npm-workspaces monorepo. Architecture is already decided. Your job is to implement it exactly, in small verified steps.

## 1. Before ANY task — mandatory reading

Read these six files, in order, **every session and before every task** (re-read the relevant parts if your context was reset):

1. `docs/01_PRD.md` — what we build; **§6 Non-Goals are forbidden**
2. `docs/02_AppFlow.md` — screens, states, navigation, error handling
3. `docs/03_UI_Spec.md` — design tokens, components, accessibility
4. `docs/04_TRD.md` — locked stack/versions, folder layout, security constraints (S-01…S-20)
5. `docs/05_Schema.md` — tables, RLS, grants, auth flow
6. `docs/06_Plan.md` — the ordered checklist, **Current pointer**, Blockers, Decisions log

`docs/00_Business_Spec_bn.md` is the Bengali business reference. On any technology conflict, `docs/04_TRD.md` wins (NestJS not Express, Vitest not Jest, `@nestjs/throttler` not `express-rate-limit`).

## 2. Execution loop (one task at a time)

1. Open `docs/06_Plan.md`; take the task at **Current pointer** (first unchecked). Never skip ahead or batch tasks.
2. State in one or two lines which task you're doing and which doc sections apply.
3. Implement the smallest change that satisfies the task's **Verify** line. Write tests with the code.
4. Run: `npm run lint && npm run typecheck && npm test` (plus the task-specific integration/e2e command). Fix failures before continuing.
5. Commit (Conventional Commits, include the task ID, e.g. `feat(fees): verify payment with segregation rule (P10-04)`).
6. **Update `docs/06_Plan.md` immediately after the step** (this is required, not optional):
   - tick the checkbox `[x]` and append ` — ✅ <YYYY-MM-DD> <short-commit-hash>`;
   - add a row to **Progress log**;
   - move **Current pointer** to the next task (`Next task`, `Last completed`, `Updated`);
   - record any deviation in **Decisions log**; any problem in **Blockers**.
7. If a doc must change because reality differs, edit the doc in the same commit and note it in the Decisions log. Never let code and docs diverge.

## 3. Stop-and-ask rules

Stop and ask the Product Owner (write it under **Blockers**) when: a task is ambiguous; an Open Decision D-1…D-9 blocks it; something would require a feature in PRD §6; a spec contradicts another; a needed library/version isn't in TRD §1; a test can only pass by weakening a security rule. Do not guess.

## 4. Non-negotiable rules

**Versions:** Use only the stack in TRD §1. Install with **exact versions**. Never run `npm update`, `npm audit fix --force`, `npx <tool>@latest`, or install any package without a version. **Prisma: only `7.10.1`** (`prisma`, `@prisma/client`, `@prisma/adapter-pg`). `prisma@latest` is v8 RC and breaks this project.
**TypeScript/ESM:** backend is ESM; every relative import ends in `.js`; no default exports (except config files); no `any`; inject with explicit `@Inject(Token)`; no `class-validator`.
**Validation & API:** Zod schemas live in `packages/contracts` and are used by both apps; schemas are `.strict()`; responses follow the envelope in TRD §3.5; money is a decimal **string**, never float arithmetic.
**Security (hard):** never read `school_id` from request input (derive from the session); every tenant table has RLS **enabled + forced** and composite FKs; repositories use only the tenant-scoped Prisma client; every non-`@Public()` route has Session→Tenant→Permission guards and a permission key; cross-tenant IDs return `404`; no secrets/OTP/passwords/tokens/PII in logs, audit summaries, fixtures or commits; no `localStorage`/`sessionStorage` for auth or PII; no `dangerouslySetInnerHTML`; never hard-delete financial, result or audit rows; recorder ≠ verifier for payments; sensitive mutations are idempotent and audited.
**Database:** change schema only through new Prisma migrations; custom SQL (RLS, grants, partial/exclusion indexes, triggers, views) goes in migration files and `docs/DATABASE.md` allow-list; never edit an applied migration; never `prisma db push`/`migrate reset` against anything but a throwaway local DB.
**Frontend:** use design tokens only (no raw hex or arbitrary spacing); implement loading/empty/error/ready states; keyboard + screen-reader accessible; all strings through i18n catalogs; follow `02_AppFlow.md` error mapping.
**Scope:** build only what the current task says. No speculative features, no refactors outside the task, no new dependencies without an ADR entry in the Decisions log.

## 5. Definition of Done

See `docs/06_Plan.md`. In short: tests + lint + typecheck green, tenant-isolation and permission tests for tenant data, a11y for UI, audit events for sensitive actions, docs and plan updated.

## 6. Useful commands

`npm run lint` · `npm run typecheck` · `npm test` · `npm run build` · `npm run prisma:generate -w backend` · `npm run prisma:migrate:dev -w backend` · `npm run prisma:migrate:deploy -w backend` · `npm run schema:drift -w backend` (schema-drift gate; creates+drops throwaway DBs) · `npm run db:seed -w backend` (dev/test only; refuses `NODE_ENV=production`) · `npm run openapi:export -w backend` (writes `docs/openapi.json`) · `npm run admin:create -w backend -- --email … --name …` (Super Admin bootstrap, password via `ADMIN_PASSWORD`) · `npm run test:integration -w backend` (needs a migrated throwaway DB: `DATABASE_URL` = its owner URL, e.g. `sms_owner` on `sms_test`, and `SMS_APP_DATABASE_URL` = the same DB connected as `sms_app` for privilege probes).
Scripts that land with their plan tasks: root `dev` (compose + both apps) and `test:e2e`.
Local services: Postgres (compose), Mailpit UI `http://localhost:8025`. No S3 emulator in dev — `STORAGE_DRIVER=local` (ADR-013). Backend `:4000`, frontend `:3000`.

## 7. Reporting style

Be concise. After each task report: task ID, what changed, how verified, and the next task. Surface risks early. Never claim a task is done without having run its Verify step.

- **Docker safety:** never run `docker compose down -v` or any volume-deleting command without explicit PO permission. In temp-clone tests always use a separate project name (`docker compose -p <temp-name> ...`).
