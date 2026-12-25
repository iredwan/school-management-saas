# RELEASE v1.0.0 — UAT sign-off & release checklist (P15-09)

> **Release date:** 2026-12-25 · **Version:** `v1.0.0` · **Scope:** MVP per `docs/01_PRD.md`
> **Commit basis:** includes all tasks P0-01 … P15-09 on `main`.

## 1. Quality gates (final run, 2026-12-25)

| Gate | Command | Result |
|---|---|---|
| Lint | `npm run lint` | ✅ 0 errors (4 pre-existing warnings) |
| Typecheck | `npm run typecheck` | ✅ backend + frontend + contracts |
| Unit tests | `npm test` | ✅ backend 216 + frontend 111 = **327 passed** |
| Integration tests | `npm run test:integration -w backend` | ✅ **55 files / 433 tests passed** (includes RLS, tenant isolation, security acceptance §5.3 #1–#16) |
| Schema drift | `npm run schema:drift -w backend` | ✅ 270 custom objects, all allow-listed, no drift |
| E2E | `npm run test:e2e -w frontend` | ✅ **20/20** (critical journeys + axe sweep, 0 serious/critical violations) |
| Dependency review | `npm run dependency:review` | ✅ exact versions, lockfile present, 0 high/critical prod advisories |
| Audit | `npm audit --omit=dev --audit-level=high` | ✅ 0 vulnerabilities |
| Trivy images | backend + frontend images | ✅ 0 HIGH / 0 CRITICAL |
| ZAP baseline | staging rehearsal (frontend image) | ✅ 0 FAIL / 58 PASS / 10 WARN (no High/Critical) |
| Secrets | gitleaks pre-commit + CI | ✅ 0 leaks |
| Performance | k6 10k-student list | ✅ p95 134.1 ms ≤ 300 ms |
| Images | backend + frontend Dockerfiles | ✅ built, non-root, boot from images (`/health/ready` 200, `/login` 200) |
| Backup/restore | RUNBOOK §3.3 rehearsal | ✅ restore into clean DB + storage archive; app boots |

## 2. UAT scenarios verified (staging rehearsal)

The Playwright critical journeys cover the full user flow in order:

1. Register → email OTP from Mailpit → auto-login → dashboard.
2. School setup (profile, policies, academic years/classes/sections/subjects).
3. Users: invite → accept (second account) → role change with password re-auth → suspend.
4. Students: create with guardians + enrollment, duplicate check, edit, URL state.
5. Attendance: take (360 px), mark all present + exception, finalize.
6. Fees: fee setup → invoice → record payment → verify (segregation enforced) → balance update.
7. Exams: create → marks grid → preview → publish → correction with reason.
8. Notices: compose → publish → feed → dashboard activity → audit log viewer.
9. Reports: preview, filters, CSV export confirm, history download.
10. Platform (Super Admin): approve, support mode (read-only + banner), suspend, archive, audit feed; blocked for other roles.
11. Accessibility: axe serious/critical scan on public and every application/platform screen.

## 3. Release steps

1. Ensure production/staging secrets and environment are set per `docs/DEPLOYMENT.md`.
2. Run migrations with `MIGRATION_DATABASE_URL` (owner role) — `npm run prisma:migrate:deploy -w backend`.
3. Deploy backend `v1.0.0` image, wait for `GET /health/ready` → 200.
4. Deploy frontend `v1.0.0` image, verify `/login` and `NEXT_PUBLIC_API_BASE_URL`.
5. Run backup (DB + storage directory together) before go-live.
6. Tag `v1.0.0` on `main`; verify a fresh clone recipe in `README.md` (optional).

## 4. Rollback plan

- Redeploy the previous image tag; migrations are additive/backward-compatible
  (expand/contract). Never `migrate reset` or edit applied migrations.
- If a data issue is found, follow `docs/RUNBOOK.md` §3 (restore DB + storage
  snapshot together) and §5 (incident response).

## 5. Sign-off

- **Product Owner approval:** recorded in `docs/06_Plan.md` → Decisions log,
  entry **P15-09 / RELEASE v1.0.0** (2026-12-25): approval to complete the P15
  release phase and tag `v1.0.0` after all gates above passed.
- **Known limitations:** see `docs/LIMITATIONS.md` (MVP non-goals, single
  instance, local-disk storage, no external penetration test).
- **Release tag:** `v1.0.0` (annotated, created on the final `main` commit).
