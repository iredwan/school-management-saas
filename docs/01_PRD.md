# 01 — Product Requirements Document (PRD)

> **Status:** Locked for MVP · **Owner:** Product Owner · **Read order:** 1 of 6
> **Authority:** This file defines *what* we build and *what we refuse to build*. If code or another doc contradicts it, this file wins on product scope; `04_TRD.md` wins on technology.
> **Business reference:** `docs/00_Business_Spec_bn.md` (v1.1, Bengali) holds the full original specification. When it says Express, Jest or `express-rate-limit`, the TRD overrides it (NestJS 12, Vitest, `@nestjs/throttler`).

---

## 1. Core problem

Small and mid-sized private schools run admissions, attendance, fee collection, exams and notices on paper registers, spreadsheets and chat groups. Consequences:

| Pain | Concrete effect |
|---|---|
| Fee records live in notebooks/Excel | Disputes over who paid what; no audit trail; leakage of cash |
| Attendance on paper | Absence patterns invisible; parents informed late (or never) |
| Marks entered in spreadsheets | Calculation errors; results altered after publication without trace |
| One shared spreadsheet for everyone | Any staff member sees (and can edit) everything, including guardian phone numbers of minors |
| Year-end promotion done by hand | Duplicated or lost student history |

**We solve this with** a multi-tenant SaaS where each school gets an isolated workspace with role-scoped access, auditable money/result workflows, and fast server-side lists that stay usable with thousands of students.

## 2. Target personas

| Persona | Who | Needs most | Primary frustration today |
|---|---|---|---|
| **School Admin** (buyer + power user) | Principal / head clerk / office manager | Whole-school visibility; control over who can do what; confidence nothing is silently changed | No oversight of staff actions |
| **Teacher** | Class/subject teacher, often on a phone | Take attendance in under a minute; enter marks without arithmetic | Duplicate data entry |
| **Accountant** | Finance clerk | Record payments, issue receipts, see outstanding dues, never touch academics | Reconciling cash against notebooks |
| **Platform Super Admin** (internal) | Our operations team | Create/suspend schools, support access that is logged | Cannot help schools safely without cross-tenant access control |

**Not personas in MVP:** students, parents/guardians (no login — see Non-Goals).

Context assumptions (confirm via Open Decisions D-3 in the Business Spec): Bangla-first UI with English available, timezone `Asia/Dhaka`, currency `BDT`, low-to-mid-range Android phones and unreliable connectivity for teachers.

## 3. MVP scope summary

One platform, many isolated schools. Modules: School setup · Users & roles · Academic structure · Students & guardians · Teachers & assignments · Admissions & year-end promotion · Attendance · Fees & payments (manual) · Exams & results · Notices · Reports/CSV export · File uploads · Audit log · Dashboard.

## 4. MVP user stories

Format: **US-ID — As a `<role>`, I want `<capability>`, so that `<outcome>`.** Every story has acceptance criteria (AC). A story is *done* only when it meets `06_Plan.md` "Definition of Done".

### 4.1 Onboarding & access
- **US-001 — As a visitor, I want to register with name/email/password and verify my email by a 6-digit OTP, so that my account is trusted.**
  AC: OTP expires in 10 min, max 5 attempts, resend cooldown 60 s, single-use; OTP never used for login; response never reveals whether an email is already registered.
- **US-002 — As a visitor, I want to sign in with Google, so that I skip passwords.**
  AC: Only Google accounts with `email_verified=true` are accepted; no automatic merge into an existing unverified password account.
- **US-003 — As a user, I want to reset a forgotten password via an emailed one-time link, so that I can regain access.**
  AC: Token single-use, expires ≤ 30 min; all other sessions revoked after reset.
- **US-004 — As a new School Admin, I want to create my school during sign-up, so that I can start immediately.** (Decision D-1: self-service creates school in `pending`; Super Admin may suspend.)
- **US-005 — As a School Admin, I want to invite staff by email and assign a role, so that they get exactly the access they need.**
  AC: Invitation token hashed, single-use, expires ≤ 72 h; the last School Admin cannot be demoted/suspended; nobody can change their own role.
- **US-006 — As a user belonging to several schools, I want to switch the active school, so that I work in the right context.**
- **US-007 — As a user, I want to see and revoke my active sessions, so that I can log out lost devices.**

### 4.2 Academic structure
- **US-010 — As a School Admin, I want to manage academic years, classes, sections and subjects, so that enrollments have a structure.**
  AC: Referenced records are deactivated, never hard-deleted; only one *current* academic year; year date ranges cannot overlap.

### 4.3 People
- **US-020 — As a School Admin, I want to add and edit students with guardians and a photo, so that records are complete.**
  AC: `student_code` unique per school; duplicate-suspect warning (same name + DOB + guardian phone) requires explicit confirm.
- **US-021 — As a School Admin/Teacher, I want a fast searchable, filterable, sortable student list, so that I find anyone in seconds.**
  AC: Server-side pagination (25 default), search by ID/name/guardian phone, filters (year, class, section, status), sort; state kept in URL.
- **US-022 — As a School Admin, I want to manage teacher profiles and class/subject assignments, so that teachers only see what they teach.**
- **US-023 — As a School Admin, I want to process admission applications through a status workflow and convert approved ones into students.**
  AC: `draft → submitted → under_review → approved | rejected`; approval creates the student + first enrollment atomically.
- **US-024 — As a School Admin, I want a year-end promotion tool with preview, per-student validation and one-click confirm.**
  AC: Single transaction; previous enrollments marked `promoted`/`completed` (never overwritten); re-running with the same idempotency key creates no duplicates.

### 4.4 Attendance
- **US-030 — As a Teacher, I want to take attendance for my assigned section in one screen ("mark all present, then exceptions"), so that it takes under a minute.**
  AC: One record per student per session (DB-enforced); editable until finalized or until the configurable edit window (default 24 h) ends; later edits by School Admin only, with reason, audited.
- **US-031 — As a School Admin, I want attendance summaries by class/date range, so that I can spot absentee patterns.**

### 4.5 Fees & payments
- **US-040 — As an Accountant, I want to define fee types/structures and generate invoices, so that dues are explicit.**
- **US-041 — As an Accountant, I want to record cash/bank/mobile payments and print a receipt, so that payers have proof.**
- **US-042 — As a School Admin or a second Accountant, I want to verify or reject recorded payments, so that no one approves their own money entry.**
  AC: Recorder ≠ verifier by default (setting may allow override, audited); outstanding balance computed server-side only.
- **US-043 — As an Accountant, I want to void/reverse a payment with a reason, never delete it, so that history stays intact.**
- **US-044 — As an Accountant, I want partial payments and discounts/waivers allocated to invoices, so that balances are accurate.**

### 4.6 Exams & results
- **US-050 — As a School Admin, I want to create exams with subjects, max/pass marks and a grading scale.**
- **US-051 — As a Teacher, I want to enter marks in a keyboard-friendly grid for my assigned subjects; grades are calculated for me.**
  AC: Marks > max rejected; absent/withheld statuses supported; grade calculation deterministic and server-side.
- **US-052 — As a School Admin, I want to preview and publish results, and correct them after publication only with a reason, so that integrity is provable.**

### 4.7 Communication, oversight, reporting
- **US-060 — As a School Admin, I want to publish notices targeted to roles/classes with optional attachments; users see an infinite-scroll feed of what applies to them.**
- **US-061 — As a School Admin, I want a dashboard with today's attendance, dues, and recent activity.**
- **US-062 — As a School Admin, I want an audit log of sensitive actions (role changes, payments, results, exports), so that I can answer "who did this?".**
- **US-063 — As a School Admin/Accountant, I want CSV reports (students, attendance summary, fee collection/outstanding, result summary), so that I can share data safely.**
  AC: Permission-scoped, row-limited, formula-injection-safe, UTF-8 BOM, every export audited.

### 4.8 Platform operations
- **US-070 — As a Super Admin, I want to list, approve, suspend and archive schools and read their audit trail, so that I can operate the platform safely.**
  AC: Every cross-tenant action is audited; suspended schools lose all access immediately (sessions revoked).

## 5. Success metrics

| Metric | Target (first 90 days after pilot go-live) | How measured |
|---|---|---|
| Attendance entry time (30-student section) | median ≤ 60 s | client timing event (no PII) |
| Student list p95 server latency (10k students, any filter) | ≤ 300 ms | API logs |
| Time from sign-up to first student created | median ≤ 15 min | funnel events |
| Payments with a verification trail | 100 % | DB query |
| Cross-tenant data leaks | **0** (release blocker) | automated isolation suite + RLS test |
| Critical/High security findings open at launch | 0 | ZAP + audit + review |
| Pilot weekly active schools | ≥ 70 % of onboarded | auth/audit events |
| Support tickets about "wrong balance/result" | < 2 per 100 schools/month | support log |

Non-functional floor: WCAG 2.2 AA for core flows; works on 360 px wide screens; no data loss on spotty networks (mutations are idempotent and retry-safe).

## 6. Out of Scope (Non-Goals) — STRICT

The agent MUST NOT build, scaffold, stub or "prepare" any of the following in MVP. If a task seems to require one, stop and ask the Product Owner.

1. Native Android/iOS apps (responsive web only).
2. **Student/guardian/parent login or portal.** Guardians are contact records only.
3. SMS, push or WhatsApp notifications; SMS OTP. (Email only.)
4. Online payment gateways (bKash, Nagad, cards, Stripe…) or automatic reconciliation. Payments are *recorded manually* and *verified by a human*.
5. Live classes / video conferencing / LMS / homework / e-learning content.
6. Timetable generator or period scheduler.
7. Payroll, HR leave, library, transport, hostel, inventory, canteen modules.
8. AI features, analytics beyond the listed reports, predictive dashboards.
9. Multi-factor authentication for roles other than Platform Super Admin (TOTP for Super Admin: see D-4).
10. Custom roles / per-user permission editor. Roles are fixed: `school_admin`, `teacher`, `accountant`, plus platform `super_admin`.
11. Billing, subscriptions, plans or invoicing *of schools by us*. (No SaaS billing in MVP.)
12. Public school website/CMS, public admission form, SEO pages.
13. Importing from other systems, except the optional student CSV import (`P8-11`, only if the Product Owner enables it).
14. PDF generation beyond the printable HTML receipt/result sheet (CSV is the export format).
15. Real-time collaboration/websockets. Polling or manual refresh only.
16. Offline-first/PWA sync. (Good error recovery is required; offline editing is not.)
17. White-labelling, custom domains per school, per-school theming.
18. Third-party analytics/tracking scripts. No sensitive value may reach any analytics.
19. Any paid security SaaS as a hard dependency.
20. External object storage services (S3, MinIO, SeaweedFS or any emulator) and CDNs. Files live on the hosting server's private disk via the `local` driver (ADR-013).

## 7. Constraints & assumptions
- Data subjects are mostly minors → data minimisation; guardian consent and retention policy are product/legal decisions (D-8).
- Free/open-source tooling by default; free tiers are never assumed permanent.
- Single backend instance is acceptable for MVP (see TRD ADR-007).

## 8. Open decisions (must be resolved before the dependent task starts)
D-1 school creation model · D-2 multi-school membership UI · D-3 locale/timezone/currency · D-4 Super Admin TOTP · D-5 attendance edit window · D-6 payment self-verify override · D-7 hosting/storage provider · D-8 retention/deletion policy · D-9 student ID format. Defaults are listed in the Business Spec §18; record outcomes as ADRs in `docs/adr/`.
