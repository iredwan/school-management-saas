# SECURITY — Threat model, control mapping & acceptance evidence

> **Created by:** P15-01 · **Authority:** `04_TRD.md` §7 (S-01…S-20) and Business Spec §5.
> Every security constraint MUST be test-covered. This file maps each constraint to the
> control in code and the test that proves it. The consolidated acceptance suite for
> Business Spec §5.3 is `backend/test/integration/security-acceptance.spec.ts` (P15-01).

## 1. Threat model (MVP, single-tenant-isolated multi-tenant SaaS)

| Threat | Primary controls | Proven by |
|---|---|---|
| Cross-tenant data access (IDOR, header/query spoofing) | Session-derived `school_id`, forced RLS on every tenant table, composite FKs, cross-tenant IDs → 404 | `rls.spec.ts`, `tenant-isolation.spec.ts`, `security-acceptance.spec.ts` #1/#11 |
| Privilege escalation / mass assignment | Fixed role bundles, strict Zod schemas (`.strict()`), permission guard, `role`/`schoolId`/`emailVerified` never accepted from input | `security-acceptance.spec.ts` #12, `route-security.spec.ts`, `auth.*.integration.spec.ts` |
| Credential stuffing / enumeration / brute force | Argon2id + dummy verify, generic responses, per-IP + per-account throttling, OTP attempt limit + resend cooldown, reset token single-use | `auth.abuse.integration.spec.ts`, `security-acceptance.spec.ts` #4/#13 |
| Session hijacking / XSS | HttpOnly session cookie, DB stores only sha256(token), CSRF double-submit + Origin allowlist, CSP nonce, React escaping, no `dangerouslySetInnerHTML` | `auth.abuse.integration.spec.ts` (#8/#9/cookie flags), `configure-app.spec.ts`, `proxy.ts` tests |
| Uploaded file abuse (malware, path traversal, public URL) | Magic-byte allowlist, size/pixel limits, sharp decode + EXIF strip, random keys, private local disk, authorised streaming only, audit | `files.integration.spec.ts`, `storage/*.spec.ts`, `image-pipeline.spec.ts` |
| Financial fraud / self-verification | Recorder ≠ verifier (DB CHECK + service), append-only finance rows, idempotency keys, full audit trail | `fees.integration.spec.ts`, `security-acceptance.spec.ts` #14/#15 |
| Result tampering after publish | Published marks locked (DB trigger), correction workflow with reason + old→new history + audit | `exams-results.integration.spec.ts`, `exams-corrections.integration.spec.ts` |
| Token/secret leakage in logs & responses | pino redaction, structured audit summaries (field names only), generic error envelope | `logging.spec.ts`, `audit-summary.spec.ts`, `all-exceptions.filter.spec.ts`, `security-acceptance.spec.ts` #7/#10 |
| Super Admin abuse | TOTP (D-4), separate platform endpoints, read-only support mode, every cross-tenant access audited | `auth.totp.integration.spec.ts`, `platform.integration.spec.ts` |
| Suspended tenant/user continues working | Session revocation on suspend/role change/password change; per-request membership + school status check | `auth.sessions.integration.spec.ts`, `tenant-guard.integration.spec.ts`, `security-acceptance.spec.ts` #16 |

## 2. TRD S-01…S-20 → implementation & test mapping

| ID | Constraint | Implementation | Evidence |
|---|---|---|---|
| S-01 | HTTPS only in production; HSTS; secure cookies; no tokens in URLs/`localStorage` | Helmet + HSTS (`configure-app.ts`), `__Host-sms_sid` + `Secure` in production (`session-cookie.ts`), cookies only (no storage tokens) | `configure-app.spec.ts`, session cookie tests |
| S-02 | Every non-public route passes Session → Tenant → Permission guards; enumerated route test | Global `APP_GUARD` order in `app.module.ts`; `describeRoutes`/`findUnprotectedRoutes` gate | `route-security.spec.ts`, `role-permission-matrix.spec.ts` (P15-02) |
| S-03 | `school_id` never read from client input; RLS enabled+forced; cross-tenant IDs → 404 | `TenantGuard` + `forTenant`/`tenantTransaction`; `app.apply_tenant_isolation` migrations; `requireSchoolId` helpers | `rls.spec.ts`, `tenant-isolation.spec.ts`, `security-acceptance.spec.ts` #1/#11 |
| S-04 | Zod `.strict()` on all inputs; reject unknown keys / privileged fields | Shared schemas in `packages/contracts` (`z.strictObject`), Standard Schema validation pipe | `validation.spec.ts`, `auth-contracts.spec.ts`, `security-acceptance.spec.ts` #12 |
| S-05 | Argon2id; password policy §3.6; no plaintext secrets/OTP/token storage | `PasswordService`: Argon2id, memoryCost 19456 KiB, timeCost 2, parallelism 1, length 10–128, common-password + email check; OTP HMAC, tokens hashed, TOTP secret AES-256-GCM | `password.service.spec.ts`, `auth-contracts.spec.ts` |
| S-06 | Rate limits §3.6 on auth/OTP/reset/upload; 429 carries `Retry-After` | `throttle.config.ts` named profiles + `AppThrottlerGuard` | `throttle.spec.ts`, `auth.abuse.integration.spec.ts` |
| S-07 | Generic responses for register/forgot/login; constant-ish timing | Generic bodies + `dummyVerify` on unknown accounts | `auth.abuse.integration.spec.ts` (enumeration parity) |
| S-08 | CORS exact-origin allowlist; credentials only for that list; CSRF guard | `enableCors` exact allowlist; `CsrfGuard` double-submit + Origin/Referer | `auth.abuse.integration.spec.ts` #9, `csrf.guard.spec.ts` |
| S-09 | Helmet headers; `Cache-Control: no-store` on authenticated responses; CSP nonce | Helmet in `configure-app.ts`; response interceptor sets `no-store`; frontend CSP in `proxy.ts` | `configure-app.spec.ts`, frontend CSP tests |
| S-10 | Uploads: magic-byte + allowlist + limits + EXIF strip + random keys + private dir + authorised download + audit | `modules/files`, `image-pipeline.ts`, `LocalStorageDriver` | `files.integration.spec.ts`, `image-pipeline.spec.ts`, `local-storage.driver.spec.ts` |
| S-11 | CSV exports: formula-injection prefixing, row limit, scope, UTF-8 BOM, audit | `modules/reports/csv.ts` + report queries + `report_exports` | `csv.spec.ts`, `reports.integration.spec.ts` |
| S-12 | Money/result/role/export actions audited; audit append-only; runtime role has no UPDATE/DELETE | `AuditService` + `audit_logs` trigger + `REVOKE UPDATE, DELETE, TRUNCATE` | `audit.integration.spec.ts`, `rls.spec.ts`, `roles-grants.spec.ts`, `security-acceptance.spec.ts` #10 |
| S-13 | Recorder ≠ verifier unless school override; financial rows never hard-deleted | Service check + DB CHECK + `REVOKE DELETE` on finance tables | `fees.integration.spec.ts`, `security-acceptance.spec.ts` #14 |
| S-14 | Idempotency on duplicate-prone mutations | `@Idempotent()` interceptor + `idempotency_keys` | `idempotency.integration.spec.ts`, `security-acceptance.spec.ts` #15 |
| S-15 | No stack traces/SQL/secret/internal paths in error responses | `AllExceptionsFilter` generic envelope | `all-exceptions.filter.spec.ts`, `security-acceptance.spec.ts` #7 |
| S-16 | Logs redact secrets; no sensitive student data in logs | pino redaction paths + audit summary builder | `logging.spec.ts`, `audit-summary.spec.ts` |
| S-17 | Lockfile, `npm audit --omit=dev --audit-level=high`, Dependabot, gitleaks, Trivy | CI jobs `audit`, `secrets`, `image-scan`, `dependency-review`; `.github/dependabot.yml` | CI workflow (P15-04) |
| S-18 | Runtime DB role least-privilege (no DDL, no BYPASSRLS); migrations by owner role | `sms_app` grants + `sms_owner` migrations | `roles-grants.spec.ts`, `rls.spec.ts` |
| S-19 | Suspended user/school ⇒ immediate session revocation and API denial | Suspension service revokes sessions; `TenantGuard` re-checks status on every request | `tenant-guard.integration.spec.ts`, `last-admin-guard.integration.spec.ts`, `security-acceptance.spec.ts` #16 |
| S-20 | Super Admin cross-tenant access only in `platformMode`, always audited; TOTP | `PlatformModule` + `PlatformAdminGuard`; support-mode read-only bundle; per-request `platform.support_access` audit | `platform.integration.spec.ts`, `auth.totp.integration.spec.ts` |

## 3. Permission keys (Business Spec §3.3, `@sms/contracts/permissions`)

Roles are fixed (`school_admin`, `teacher`, `accountant`; platform `super_admin`), and every
non-public route declares one of these keys or `@Authenticated()` (session-only context routes):

`users.read`, `users.manage`, `students.read`, `students.write`, `teachers.read`,
`teachers.write`, `admissions.review`, `promotions.execute`, `attendance.read`,
`attendance.write`, `attendance.finalize`, `fees.invoices.manage`, `fees.payments.record`,
`fees.payments.verify`, `fees.payments.void`, `exams.manage`, `marks.enter`,
`results.publish`, `results.correct`, `notices.read`, `notices.publish`, `reports.view`,
`reports.export`, `audit.read`, `files.upload`, `files.read`, `files.delete`.

The generated matrix test (`role-permission-matrix.spec.ts`, P15-02) enumerates every
route in the real `AppModule` and asserts the role × endpoint matrix derived from
`ROLE_PERMISSIONS`; any route using an unknown permission key fails the build.

## 4. Password, session & crypto parameters

- **Password hashing:** Argon2id, `memoryCost = 19456 KiB`, `timeCost = 2`, `parallelism = 1`
  (OWASP Password Storage Cheat Sheet minimum). Length 10–128, no composition rules,
  bundled common-password block-list, password may not equal the account email. Rehash on
  login when parameters change.
- **Sessions:** 32 random bytes (base64url) in cookie; DB stores only `sha256(token)`;
  idle 60 min (sliding, write throttled to 1/60 s), absolute 12 h, remember-me 14 d
  (disabled for `school_admin`/`accountant`); rotate on login and role/permission change;
  revoke all on password change/reset/suspension.
- **OTP:** 6 digits via `crypto.randomInt`, stored as `HMAC-SHA256(OTP_HMAC_SECRET, userId||code)`,
  10 min TTL, 5 attempts, 60 s resend cooldown, single active OTP, single-use.
- **Secrets at rest:** PKCE verifier and TOTP secret encrypted with AES-256-GCM keyed from
  `SESSION_SECRET`; reset/invitation/CSRF values stored hashed.
- **Money/results:** decimal strings in the API, NUMERIC in PostgreSQL, no float arithmetic.

## 5. Business Spec §5.3 acceptance suite

`backend/test/integration/security-acceptance.spec.ts` runs all 16 acceptance items:

1. School A admin cannot read/modify School B student (404, row unchanged).
2. Teacher cannot verify a payment and cannot edit another school's attendance.
3. Unverified email blocked from restricted action (403 `EMAIL_NOT_VERIFIED`).
4. Bad OTPs rejected; 5 failed attempts lock the code.
5. Anonymous → 401; authenticated-but-unauthorized → 403.
6. SQL-injection search returns no rows; XSS payload stored inert as JSON.
7. Error envelope exposes no stack trace/SQL/secret and carries a requestId.
8. Logout revokes the session server-side (next request 401).
9. Foreign-origin credentialed request gets no `Access-Control-Allow-Origin` and is rejected.
10. Sensitive action audit row records actor, tenant, action, target, timestamp, no secrets.
11. Cross-tenant record id → 404 without leaking record data.
12. Extra `schoolId` / `role` / `platformRole` fields rejected; no privilege escalation.
13. Password reset kills old sessions; reset token is single-use.
14. Payment recorder cannot verify the same payment (403).
15. Replaying the same `Idempotency-Key` returns the same payment without duplicates.
16. Suspending a member revokes their active session immediately.

## 6. Operational security checklist

- Production requires HTTPS (TLS termination at the reverse proxy) and HSTS.
- Cookies: `__Host-sms_sid` (`Secure`, `HttpOnly`, `SameSite=Lax`); CORS exact-origin allowlist.
- `TRUST_PROXY` must match the real proxy hop count before relying on IP rate limits.
- Deployment topology ADR-010: sibling subdomains of one registrable domain (or single-origin
  reverse proxy).
- `STORAGE_LOCAL_DIR` must be an absolute path on a persistent volume outside any web root;
  boot fails when the directory is missing/unwritable (`ADR-013`). Back up the database and
  storage directory **together** (see `docs/RUNBOOK.md`).
- Separate credentials/databases for dev, staging and production; seed data never deployed to
  production.
- Rotate `SESSION_SECRET`, `OTP_HMAC_SECRET`, `CURSOR_HMAC_SECRET`, SMTP and Google OAuth
  secrets per the RUNBOOK; rotating `SESSION_SECRET` invalidates active sessions.
- Incident response: revoke sessions by suspending users / updating `auth_sessions.revoked_at`,
  roll secrets, preserve audit logs (append-only).

## 7. Post-release security hardening (2026-12-25)

- **Super Admin Google login:** `GET /auth/google/callback` refuses to create a
  session for `platform_role = super_admin`; those accounts must authenticate
  with password + TOTP/recovery code (`google_failed` redirect, `auth.login_failed`
  audit `google_totp_required`).
- **Fee reports:** `GET /reports/fees` (and fee CSV exports) are restricted in
  the service to `school_admin` and `accountant`; teachers keep `reports.view`
  for the non-financial reports only. The UI hides the fee report card for
  other roles.
- **File access:** non-admin reads are limited to own uploads or files linked
  to entity types the role may view (teacher: student/teacher/notice;
  accountant: student/notice); unlinked files return 404 to non-owners.
  Deletes are limited to the uploader or a school admin, so an accountant can
  no longer delete another user's file.
- **Login lockout resistance:** the per-account login throttle is keyed by
  email + client IP. The per-IP limit still blocks brute force from one
  address without letting an attacker lock a victim out from another IP.
- **verify-email enumeration parity:** unknown emails and already-verified
  accounts return the same `OTP_INVALID` response and message.
