# RUNBOOK — Operations, migrations, backup/restore, secrets & incidents

> **Created by:** P15-07 · Companions: `docs/DEPLOYMENT.md` (production checklist),
> `docs/SECURITY.md` (controls), `docs/DATABASE.md` (schema allow-list).
> Local dev runs Postgres 18 + Mailpit via `docker compose`; production uses
> the images from `backend/Dockerfile` and `frontend/Dockerfile` (ADR-013: files
> live on the host's private local disk — **no object storage**).

## 1. Migrations & release order

1. **Back up first** (section 3) — database and storage directory together.
2. Run migrations as a controlled release step with the owner role:
   ```bash
   MIGRATION_DATABASE_URL=postgresql://sms_owner:<sms_owner_password>@db:5432/sms_prod \
     npm run prisma:migrate:deploy -w backend
   ```
   Never run migrations from the runtime container; the runtime connects as
   `sms_app` (no DDL, `NOBYPASSRLS`).
3. Deploy the new backend image, wait for `GET /health/ready` → 200.
4. Deploy the new frontend image, verify `/login` + `GET /api/v1/auth/csrf`.
5. Never run `prisma db push`, `prisma migrate reset` or `git clean -xdf`
   (WF-20) against shared/production environments.
6. **Rollback:** redeploy the previous image tag. Migrations follow
   expand/contract: deploy additive migrations and keep the previous app version
   readable; destructive changes wait one release. If a migration must be
   reverted, write a new forward migration — never edit an applied one.

## 2. Storage directory (ADR-013 §3.7)

- `STORAGE_LOCAL_DIR` must be an absolute path on a persistent volume/disk
  outside any web root; it must exist and be writable by the container uid
  (`node`, 1000). Boot fails fast otherwise.
- Uploads live under random keys; no user path input. Orphan/stale cleanup runs
  hourly (`file-cleanup` job) and soft-deleted files purge after 30 days.
- **Backups must include the storage directory** with the database snapshot
  (same cutoff). Restoring only the DB leaves files orphaned or 404.

## 3. Backup & restore

### 3.1 Backup (nightly minimum; RPO target 24 h, RTO ≤ 2 h)

```bash
# 1) Database (custom format, restorable with pg_restore)
pg_dump "$MIGRATION_DATABASE_URL" --format=custom --file=/backup/sms-$(date +%F).dump
# 2) Storage directory — SAME snapshot window as the DB dump
tar -czf /backup/storage-$(date +%F).tgz -C "$STORAGE_LOCAL_DIR_PARENT" "$(basename "$STORAGE_LOCAL_DIR")"
# 3) Copy both files off-host (encrypted at rest, separate location); keep ≥ 14 daily + monthly.
```

Verify the backup completed (non-zero size, `pg_restore --list` succeeds) before
pruning older copies.

### 3.2 Restore procedure

```bash
# Clean database owned by sms_owner
createdb -O sms_owner sms_restore
pg_restore --no-owner --role=sms_owner -d sms_restore /backup/sms-YYYY-MM-DD.dump
# Storage
mkdir -p /srv/sms/storage-restore
tar -xzf /backup/storage-YYYY-MM-DD.tgz -C /srv/sms/storage-restore
# Boot the app pointing DATABASE_URL at sms_restore and STORAGE_LOCAL_DIR at the restored dir;
# verify GET /health/ready → 200, then spot-check a student/document.
```

### 3.3 Rehearsal record — 2026-12-25 (P15-07)

- Dumped the live dev database (`sms_dev`, custom format) and archived
  `storage-private/` (180 files) in one snapshot window.
- Restored the dump into a clean `sms_restore_check` database owned by
  `sms_owner` (`pg_restore --no-owner --role=sms_owner`) — 10,251 students and
  all schema/RLS/policies present.
- Extracted the storage archive into a clean directory (180 files) and compared
  counts.
- Booted the compiled backend against the restored database with the restored
  storage directory: `GET /health/live` → 200, `GET /health/ready` → 200
  (Nest application started). Result: **restore verified**.

## 4. Secret rotation

| Secret | Where | Rotation impact | Steps |
|---|---|---|---|
| `SESSION_SECRET` | backend env | Encrypts PKCE verifier + TOTP secrets; changing it invalidates active sessions (users sign in again) and makes old TOTP secrets undecryptable — rotate only with an admin TOTP reset plan | Update secret in secret manager → restart backend containers → verify login |
| `OTP_HMAC_SECRET` | backend env | Existing unused OTPs fail validation | Update → restart → users request a new OTP |
| `CURSOR_HMAC_SECRET` | backend env | Old pagination cursors return 400 | Update → restart |
| `DATABASE_URL` (`sms_app` password) | Postgres + backend env | Brief auth failures if mismatched | `ALTER ROLE sms_app PASSWORD` → update secret → restart |
| `MIGRATION_DATABASE_URL` (`sms_owner`) | release pipeline only | None at runtime | Rotate in pipeline secret store |
| SMTP credentials | backend env | Verification/reset/invite mail pauses | Rotate at provider → update env → restart → test send |
| Google OAuth client secret | backend env + Google console | Google sign-in fails until both updated | Rotate in Google console → update env → restart |

Never commit secrets; `.env.example` holds placeholders only. Sessions can be
force-revoked with `UPDATE auth_sessions SET revoked_at = now(), revoked_reason = 'admin' WHERE revoked_at IS NULL`
(or per user/school via the suspension flow, S-19).

## 5. Incident response

1. **Contain:** revoke affected sessions (suspend user/membership or update
   `auth_sessions.revoked_at`), rotate the relevant secret(s) above, block the
   offending source at the proxy if applicable.
2. **Preserve evidence:** `audit_logs` are append-only (trigger + revoked
   UPDATE/DELETE); copy audit rows and application logs (pino redacts secrets)
   before any remediation that changes data.
3. **Assess scope:** filter `audit_logs` by actor/school/target/request_id; use
   `request_id` from the user-reported error envelope.
4. **Remediate:** patch via a new migration/code commit, deploy behind the
   normal release process, and add/refresh a regression test.
5. **Report:** record the timeline and actions in the project decisions log;
   notify the Product Owner and affected schools if data was exposed.
6. **Contacts:** Product Owner (project owner), hosting provider support,
   SMTP/Google provider consoles. No paid security SaaS is a hard dependency.

## 6. Monitoring & health

- `GET /health/live` (process alive) and `GET /health/ready` (DB connectivity;
  generic 503 without details).
- Alert on: readiness failures, 5xx rate, DB connections/disk, failed-login
  spikes, email delivery failures, storage free-space below threshold.
- Logs are structured JSON (pino) with request id, route, status, duration and
  safe actor/school ids; passwords, OTPs, cookies, auth headers and student PII
  are never logged.
- Background jobs (single instance, ADR-007): hourly `purge-expired` (sessions/
  OTPs/reset tokens/oauth states/idempotency keys), hourly `file-cleanup`,
  scheduled notice publish. Both take advisory transaction locks and are
  idempotent.
- Data retention: sessions/OTP/reset/oauth purged on expiry + 7 d; idempotency
  keys 24 h; soft-deleted files purged after 30 d; audit logs retained ≥ 12
  months; backups ≥ 14 daily + monthly.

## 7. Staging UAT & release checklist (P15-09)

- [ ] Migrations applied to staging; `/health/ready` 200.
- [ ] Smoke: register → verify → login → student → attendance → invoice →
      payment → verify → exam → publish → notice → export.
- [ ] `npm run lint && npm run typecheck && npm test` green.
- [ ] Integration + tenant-isolation + e2e (incl. axe) green in CI.
- [ ] `npm audit --omit=dev --audit-level=high` 0; Trivy images 0 HIGH/CRITICAL;
      gitleaks 0; ZAP baseline 0 FAIL (record report).
- [ ] Backup + restore rehearsal repeated on staging; storage volume backed up
      together with the DB.
- [ ] `docs/API.md`, `DATABASE.md`, `SECURITY.md`, `TEST-PLAN.md`, deployment
      checklist and known limitations reviewed.
- [ ] Product Owner sign-off recorded in `docs/06_Plan.md` → tag `v1.0.0`.
