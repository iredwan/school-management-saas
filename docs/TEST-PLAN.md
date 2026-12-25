# TEST PLAN — Strategy, commands, suites & acceptance (P15-08)

> Companion to `docs/SECURITY.md` (S-01…S-20 + Business Spec §5.3 evidence) and
> `docs/06_Plan.md` (per-task Verify lines). All commands run from the repo root.

## 1. Test levels

| Level | Scope | Command | Where |
|---|---|---|---|
| Static | ESLint (a11y/react/next rules), TypeScript (strict, no `any`), raw-SQL guard, route-security gate | `npm run lint && npm run typecheck` | CI jobs `lint`, `typecheck` |
| Contracts | Prisma enums ↔ `@sms/contracts` values; Zod request schemas; permission catalog/matrix | `npm test -w backend -- src/database/enums.consistency.spec.ts` and unit run | CI `contracts-consistency`, `unit` |
| Unit (backend) | Services, validation, cursor/pagination, CSV, image pipeline, audit summary, throttling, role-permission matrix | `npm test -w backend` | CI `unit` |
| Unit (frontend) | Components, a11y primitives (axe in jsdom), i18n parity, utils | `npm test -w frontend` | CI `unit` |
| Schema drift | Every migration applied to a throwaway DB; Prisma diff; custom objects vs `docs/DATABASE.md` allow-list | `npm run schema:drift -w backend` | CI `schema-drift` |
| Integration | Real `AppModule` + real Postgres + forced RLS, `sms_app` runtime role, owner fixtures | `npm run test:integration -w backend` | CI `integration` |
| Tenant isolation | Dedicated two-tenant suite over all core endpoints + RLS probe | `npx vitest run --config vitest.integration.config.ts test/integration/tenant-isolation.spec.ts` (in `backend/`) | CI `tenant-isolation` |
| Security acceptance | Business Spec §5.3 items #1–#16 in one suite | `security-acceptance.spec.ts` (part of integration run) | CI `integration` |
| E2E | Playwright against a built stack (Postgres, Mailpit, backend :4000, frontend :3000) — critical journeys for every module + axe WCAG 2.2 AA sweep over every screen | `npm run test:e2e -w frontend` | CI `e2e` |
| Performance | 10,000-student seed + k6 list latency p95 ≤ 300 ms | `node backend/scripts/perf-seed.mjs` then `perf/students-list.js` | Manual/periodic (`docs/perf/`) |
| Security gates | `npm audit --omit=dev --audit-level=high`, dependency review script, gitleaks, Trivy image scan, ZAP baseline (staging workflow) | `npm run dependency:review`, CI `secrets`/`image-scan`, `zap-baseline.yml` | CI + manual staging |

## 2. Local prerequisites

```bash
docker compose up -d          # Postgres 18 + Mailpit (no object storage — ADR-013)
npm ci
npm run build -w @sms/contracts
npm run generate -w backend
npm run prisma:migrate:deploy -w backend
```

For integration tests against a throwaway database, set `DATABASE_URL` to the
`sms_owner` URL of that database and `SMS_APP_DATABASE_URL` to the `sms_app`
URL of the same database (CI creates `sms_test` with `backend/scripts/ci-db-init.mjs`).

For Playwright: build both apps, run the backend (`NODE_ENV=test PORT=4000`) and
frontend (`next start -p 3000`), plus Mailpit. The e2e specs share one
in-memory register/login budget per IP (5/h register, 10/15 min login) — run
against a freshly started backend or restart it between runs. Rate-limit
counters are in-memory by design (ADR-007).

## 3. Critical E2E journeys (`frontend/tests/e2e`)

| Spec | Journey |
|---|---|
| `auth.spec.ts` | register → OTP from Mailpit → dashboard; login; generic wrong-password error |
| `profile.spec.ts` | sessions list/revoke, password change, theme + language |
| `reset.spec.ts` | forgot → reset link → token stripped → login; OAuth error page; static status pages |
| `users.spec.ts` | settings + invite → accept → role change (re-auth) → suspend → blocked self-escalation; academic structure; students; teachers; admissions + promotion; attendance (360 px); fees setup → invoice → payment → verify; exams → marks → preview → publish → correction; notices + audit; reports preview/export/history |
| `zz-platform.spec.ts` | Super Admin approve/support/suspend/archive + user search + cross-tenant audit; non-admins blocked |
| `zzz-a11y.spec.ts` | axe serious/critical gate on public screens + every application screen/detail route (incl. platform via `zz-platform`) |

No serious/critical axe violations are allowed (`frontend/tests/e2e/axe.ts`).

## 4. Data & fixtures

- Integration tests use `P5Fixture` (`backend/src/test-support/fixture.ts`), which
  boots the real `AppModule`, overrides only config/mail transport, and creates
  tenants through the real register→verify API. Each spec uses unique emails/IPs.
- `npm run db:seed -w backend` (dev/test only, refuses `NODE_ENV=production`)
  creates a deterministic Super Admin + 2 schools with academic structure,
  students, fees and grading scales.
- Real secrets never appear in fixtures or logs; the mail transport is replaced
  with an in-memory capture double in tests.
- The perf dataset is separate (`backend/scripts/perf-seed.mjs`, `perf-school-10k`).

## 5. Security & acceptance evidence

- Business Spec §5.3 (#1–#16): `backend/test/integration/security-acceptance.spec.ts`.
- TRD S-01…S-20 mapping: `docs/SECURITY.md` §2.
- Role × endpoint matrix: `backend/src/common/security/role-permission-matrix.spec.ts`.
- Route protection gate: `backend/src/common/security/route-security.spec.ts`.
- Performance report: `docs/perf/README.md` + `docs/perf/k6-students-list.txt`.
- ZAP baseline: `docs/security/zap-baseline.md` (0 FAIL / 58 PASS).
- Trivy images: 0 HIGH/CRITICAL; `npm audit` production: 0 high/critical.

## 6. Release acceptance checklist

1. `npm run lint && npm run typecheck && npm test` green.
2. `npm run schema:drift -w backend` green.
3. Integration suite (including security acceptance and RLS) green.
4. `npm run test:e2e -w frontend` green (20 tests incl. axe sweep).
5. `npm run dependency:review` green; CI `secrets`, `image-scan`, `audit` green.
6. Restore rehearsal recorded in `docs/RUNBOOK.md` §3.3.
7. Product Owner UAT sign-off recorded in `docs/06_Plan.md` Decisions log.
