# Known limitations & deferred features (MVP)

> **Created by:** P15-08 · **Scope authority:** `docs/01_PRD.md` §6 Non-Goals and
> `docs/06_Plan.md`. Items below are intentional MVP boundaries, not bugs.

## 1. Out of scope by PRD §6 (do not build without a PRD change)

- No native mobile apps (responsive web only). No student/parent/guardian login.
- No SMS/push/WhatsApp notifications or SMS OTP (email only).
- No online payment gateway, automatic reconciliation or SaaS billing for schools.
- No timetable generator, payroll/HR/leave, library, transport, hostel, inventory or canteen.
- No AI features, predictive dashboards or analytics beyond the listed reports.
- No custom roles / per-user permission editor (fixed roles: `school_admin`,
  `teacher`, `accountant`; platform `super_admin`).
- No public school website/CMS, public admission form or SEO pages.
- No import from other systems (student CSV import P8-11 only if the PO enables it).
- No PDF generation beyond printable HTML receipts/result sheets; CSV is the export format.
- No real-time collaboration/websockets; no offline-first/PWA sync.
- No white-labelling, custom domains or per-school theming.
- No third-party analytics/tracking scripts; no paid security SaaS as a hard dependency.
- No external object storage (S3/MinIO/SeaweedFS/CDN) — files use the local disk
  driver only (ADR-013).

## 2. Architectural / operational boundaries

- **Single backend instance** (ADR-007): in-process cron jobs and in-memory rate
  limiting. Background jobs take transaction advisory locks so a second instance
  is safe for cleanup, but distributed rate limiting would require a shared
  store (new ADR).
- **Files** live on the host's private disk; sharing across multiple backend
  instances or horizontal scaling of uploads would need a separate ADR. Backups
  must include the storage directory together with the database (RUNBOOK §3).
- **Super Admin TOTP** (D-4) is mandatory and is the only MFA role; recovery
  codes are single-use. Rotating `SESSION_SECRET` invalidates encrypted TOTP
  secrets (RUNBOOK §4).
- **Prisma pinned to 7.10.1**: Prisma 8 RC/major upgrades are blocked by
  Dependabot and require a new ADR. Node stays on 24 LTS until a verified ADR.
- **Zod validation** uses Nest 12 Standard Schema; `class-validator` is not used.
- **Email delivery** depends on the configured SMTP provider; failures are
  generic and never leak account existence.
- **Malware scanning**: no external antivirus SaaS; risk is mitigated by strict
  MIME/magic-byte allowlist, image re-encoding and private storage. DOCX and
  executable/HTML/SVG uploads are rejected.
- **Audit log retention**: ≥ 12 months in the primary table; monthly range
  partitioning is a post-MVP task (05_Schema §3.10).
- **Data retention / legal erasure (D-8)**: student/teacher hard-erase is a
  documented manual anonymisation procedure preserving financial/result
  integrity, not a self-service workflow.
- **Performance target verified** for the 10k-student list (p95 134 ms) under a
  controlled 5 req/s profile on local hardware; production capacity depends on
  hosting sizing and should be re-measured on staging.
- **E2E rate limits**: register/login throttles are in-memory; repeated local
  e2e runs need a backend restart to reset the budget.
- **Google OIDC**: production requires real Google credentials and the exact
  redirect URI allowlist; tests use injected doubles.
- **Staging environment**: ZAP baseline and UAT were rehearsed locally against
  the built images; a hosted staging run must be repeated with the production
  domain/TLS before public launch (`docs/TEST-PLAN.md` §6, `.github/workflows/zap-baseline.yml`).

## 3. Post-MVP ideas (explicitly deferred)

- Student CSV import (P8-11) — only if the Product Owner enables it.
- Audit log monthly partitioning.
- Optional Postgres PgBouncer/connection pooling tuning for larger deployments.
- Independent penetration test / external security review before a wide public launch.
