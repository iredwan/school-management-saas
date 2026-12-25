# 05 — Database Schema, Row-Level Security & Auth Flow

> **Read order:** 5 of 6 · **Engine:** PostgreSQL 18 · **ORM/migrations:** Prisma 7.10.1 (see TRD §1.2 for the Prisma trap)
> **Authority:** This file is the schema contract. `schema.prisma` and migrations MUST match it. Anything Prisma cannot express (RLS, partial/exclusion indexes, triggers, views, grants, CHECKs) lives as hand-written SQL appended inside the migration file itself (created with `prisma migrate dev --create-only`, then edited). Reusable SQL helpers, when a task introduces them (`P1-05`/`P1-07`), may live under `backend/prisma/sql/`. Never edit an applied migration.

---

## 0. Conventions

- Names `snake_case`; tables plural. Prisma models are PascalCase with `@@map`/`@map`.
- **Primary key:** `id uuid PRIMARY KEY DEFAULT uuidv7()` (PG 18 native; time-ordered → good index locality; ADR-011).
- **Timestamps:** `created_at timestamptz NOT NULL DEFAULT now()`, `updated_at timestamptz NOT NULL DEFAULT now()` maintained by trigger `app.set_updated_at()`. Business dates use `date`.
- **Tenant tables** (everything with `school_id`): `school_id uuid NOT NULL REFERENCES schools(id)` and **`UNIQUE (school_id, id)`** so children can use *composite foreign keys* `(school_id, parent_id) REFERENCES parent(school_id, id)` — this makes cross-school references impossible at the database level.
- Unless stated, every table below also has `id`, `created_at`, `updated_at`; tenant tables also have `school_id`. "**v**" = has `version int NOT NULL DEFAULT 1` (optimistic locking).
- Money: `numeric(12,2) CHECK (>= 0)`. Percent: `numeric(5,2)`. Marks: `numeric(6,2)`. Emails stored **lower-cased** (`CHECK (email = lower(email))`), no `citext`.
- Soft delete (`deleted_at timestamptz`) only where stated; unique constraints on soft-deletable tables are **partial** (`WHERE deleted_at IS NULL`) unless the value must stay reserved forever (then plain unique).
- Financial, result and audit rows are **never hard-deleted** (enforced by `REVOKE DELETE` below).

## 1. Extensions, enums, roles, grants

```sql
CREATE EXTENSION IF NOT EXISTS btree_gist;   -- exclusion constraints
CREATE EXTENSION IF NOT EXISTS pg_trgm;      -- fuzzy/substring search indexes
CREATE SCHEMA IF NOT EXISTS app;
```

**Enums** (Postgres `ENUM`, mirrored 1:1 in `@sms/contracts`):

| Enum | Values |
|---|---|
| `school_status` | `pending, active, suspended, archived` |
| `user_status` | `active, disabled` |
| `platform_role` | `none, super_admin` |
| `role_key` | `school_admin, teacher, accountant` |
| `membership_status` | `active, suspended, removed` |
| `gender` | `male, female, other, unspecified` |
| `person_status` | `active, inactive, graduated, transferred` (students) / `active, inactive` used for teachers via CHECK |
| `academic_year_status` | `planned, active, closed` |
| `enrollment_status` | `active, promoted, completed, withdrawn, repeated` |
| `admission_status` | `draft, submitted, under_review, approved, rejected` |
| `promotion_outcome` | `promoted, repeated, skipped, error` |
| `attendance_session_status` | `draft, finalized, cancelled` |
| `attendance_status` | `present, absent, late, excused` |
| `fee_frequency` | `one_time, monthly, term, annual` |
| `invoice_status` | `open, partially_paid, paid, void` |
| `payment_method` | `cash, bank, mobile` |
| `payment_status` | `recorded, verified, rejected, voided` |
| `exam_status` | `draft, marks_entry, preview, published` |
| `mark_status` | `present, absent, withheld` |
| `notice_status` | `draft, scheduled, published, archived` |
| `notice_audience_type` | `all, roles, classes` |
| `file_status` | `pending, processing, ready, rejected, quarantined` |
| `file_kind` | `profile_photo, admission_document, teacher_document, notice_attachment, result_attachment, other` |
| `export_status` | `processing, ready, failed, expired` |

**Database roles & privileges**

```sql
-- sms_owner: runs migrations, owns all objects (used only by the release step)
-- sms_app  : runtime role used by NestJS — cannot bypass RLS, cannot run DDL
CREATE ROLE sms_app LOGIN PASSWORD '<from secret store>' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
GRANT USAGE ON SCHEMA public, app TO sms_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO sms_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO sms_app;
ALTER DEFAULT PRIVILEGES FOR ROLE sms_owner IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO sms_app;

-- immutable / never hard-deleted
REVOKE UPDATE, DELETE, TRUNCATE ON audit_logs FROM sms_app;
REVOKE DELETE, TRUNCATE ON payments, payment_allocations, student_invoices,
                           exam_results, exam_marks, result_corrections FROM sms_app;
```
Production connection strings: `DATABASE_URL` → `sms_app`; `MIGRATION_DATABASE_URL` → `sms_owner`.

## 2. Row-Level Security

### 2.1 Context functions (set per transaction by the backend; see §6)

```sql
CREATE FUNCTION app.current_school_id() RETURNS uuid LANGUAGE sql STABLE
  AS $$ SELECT NULLIF(current_setting('app.current_school_id', true), '')::uuid $$;
CREATE FUNCTION app.current_user_id() RETURNS uuid LANGUAGE sql STABLE
  AS $$ SELECT NULLIF(current_setting('app.current_user_id', true), '')::uuid $$;
CREATE FUNCTION app.platform_mode() RETURNS boolean LANGUAGE sql STABLE
  AS $$ SELECT COALESCE(current_setting('app.platform_mode', true), 'off') = 'on' $$;
```
Unset/empty context ⇒ `NULL` ⇒ policies match **no rows** (fail closed).

### 2.2 Standard policy for every tenant table `T`

```sql
ALTER TABLE T ENABLE ROW LEVEL SECURITY;
ALTER TABLE T FORCE  ROW LEVEL SECURITY;      -- applies even to the table owner
CREATE POLICY tenant_isolation ON T
  USING      (school_id = app.current_school_id())
  WITH CHECK (school_id = app.current_school_id());
CREATE POLICY platform_read ON T FOR SELECT
  USING (app.platform_mode());                -- Super Admin support mode is READ-ONLY on tenant data
```

### 2.3 Special policies
| Table | Policy |
|---|---|
| `schools` | `SELECT`: `id = app.current_school_id() OR id IN (SELECT school_id FROM school_memberships WHERE user_id = app.current_user_id() AND status='active') OR app.platform_mode()`. `UPDATE`: `id = app.current_school_id() OR app.platform_mode()` (status changes by Super Admin only enforced in service + permission). `INSERT`: `WITH CHECK (created_by = app.current_user_id())` (sign-up) |
| `school_memberships` | `USING (school_id = app.current_school_id() OR user_id = app.current_user_id())` so a user can list *their own* memberships before choosing a school; `WITH CHECK (school_id = app.current_school_id())` plus platform write policy for suspend |
| `audit_logs` | `SELECT`: `school_id = app.current_school_id() OR (school_id IS NULL AND app.platform_mode()) OR app.platform_mode()`. `INSERT`: `school_id IS NULL` (platform events) `OR school_id = app.current_school_id() OR app.platform_mode()` — fail-closed, so a row naming another school is rejected (P1-07 refinement; the service sets the fields). No `UPDATE/DELETE` policy (revoked + trigger) |
| `user_invitations` | tenant policy for admins; token acceptance uses `SECURITY DEFINER` function `app.find_invitation(token_hash bytea)` (owner-owned, `SET search_path = public, app`) that returns the single matching pending row |
| `idempotency_keys` (extra, P2-13) | standard `tenant_isolation` + `platform_read`, plus `purge_expired` `FOR DELETE USING (app.platform_mode() AND expires_at < now())`. `app.purge_expired()` toggles `platform_mode` transaction-locally (existing `platform_read` gives the SELECT visibility PostgreSQL requires for DELETE) only while it removes already-expired keys, then restores the previous value — unexpired rows stay invisible and undeletable outside their tenant |
| Global auth tables (`users`, `password_credentials`, `oauth_accounts`, `auth_sessions`, `email_verification_otps`, `password_reset_tokens`, `oauth_flow_states`, `user_totp_credentials`, `user_recovery_codes`) | **No RLS** (no `school_id`). Protected by app-layer + they are only reachable through `AuthModule` repositories; `sms_app` has no direct path from tenant modules (code-review rule) |

### 2.4 Mandatory automated checks (`backend/test/integration/rls.spec.ts`)
1. For each table having a `school_id` column (queried from `information_schema`): `relrowsecurity AND relforcerowsecurity` are true and `tenant_isolation` policy exists. Exempt list is explicit (`audit_logs` special: `audit_logs_select` + `audit_logs_insert` only). P1-07 implements this suite in `backend/test/integration/rls.spec.ts`.
2. Connect as `sms_app`; with context = school A, inserting/reading/updating/deleting rows of school B affects **0 rows**; with *no* context all reads return 0 rows.
3. `sms_app` has no `BYPASSRLS`, `SUPERUSER`, or ownership of tables.
4. `UPDATE/DELETE` on `audit_logs`, `DELETE` on money/result tables fail for `sms_app`.

## 3. Tables

### 3.1 Identity & sessions (global — no RLS)

**users**
| Column | Type | Constraints / default |
|---|---|---|
| email | text | NOT NULL, `CHECK (email = lower(email))`, UNIQUE |
| email_verified_at | timestamptz | NULL until verified |
| name | text | NOT NULL, length 1–120 |
| status | user_status | NOT NULL DEFAULT `active` |
| platform_role | platform_role | NOT NULL DEFAULT `none` |
| locale | text | NOT NULL DEFAULT `bn` CHECK in (`bn`,`en`) |
| last_login_at | timestamptz | |
Indexes: unique(email); `(platform_role) WHERE platform_role <> 'none'`.

**password_credentials** — `user_id uuid PK FK users ON DELETE CASCADE`, `password_hash text NOT NULL` (Argon2id encoded), `password_changed_at timestamptz NOT NULL DEFAULT now()`.

**oauth_accounts** — `user_id FK`, `provider text NOT NULL CHECK (provider IN ('google'))`, `provider_user_id text NOT NULL`, `email_at_link text NOT NULL`; UNIQUE `(provider, provider_user_id)`; index `(user_id)`.

**auth_sessions**
| Column | Type | Constraints |
|---|---|---|
| user_id | uuid | NOT NULL FK users ON DELETE CASCADE |
| token_hash | bytea | NOT NULL UNIQUE (`sha256` of cookie token) |
| active_school_id | uuid | FK schools ON DELETE SET NULL |
| support_school_id | uuid | FK schools ON DELETE SET NULL; Super Admin support mode (P14-01) — the school viewed read-only in this session, set only by `POST /platform/schools/:id/support` |
| created_at / last_seen_at | timestamptz | NOT NULL |
| idle_expires_at / absolute_expires_at | timestamptz | NOT NULL |
| reauth_at | timestamptz | last password re-authentication (step-up) |
| revoked_at / revoked_reason | timestamptz / text | |
| ip | inet | |
| user_agent | text | truncated to 200 chars |
| csrf_secret_hash | bytea | NOT NULL |
Indexes: unique(token_hash); `(user_id) WHERE revoked_at IS NULL`; `(absolute_expires_at)` for purge.

**email_verification_otps** — `user_id FK`, `code_hmac bytea NOT NULL`, `expires_at timestamptz NOT NULL`, `attempts smallint NOT NULL DEFAULT 0`, `max_attempts smallint NOT NULL DEFAULT 5`, `consumed_at`, `invalidated_at`, `sent_at timestamptz NOT NULL DEFAULT now()`. **Partial UNIQUE `(user_id) WHERE consumed_at IS NULL AND invalidated_at IS NULL`** (one active OTP).

**password_reset_tokens** — `user_id FK`, `token_hash bytea NOT NULL UNIQUE`, `expires_at NOT NULL`, `used_at`, `requested_ip inet`. Index `(user_id, created_at DESC)`.

**oauth_flow_states** — `state_hash bytea UNIQUE NOT NULL`, `nonce_hash bytea NOT NULL`, `code_verifier_enc bytea NOT NULL` (AES-GCM with key derived from `SESSION_SECRET`), `next_path text`, `expires_at NOT NULL` (≤ 10 min), `consumed_at`.

**user_totp_credentials** (Super Admin, D-4) — `user_id PK FK`, `secret_enc bytea NOT NULL`, `confirmed_at`. **user_recovery_codes** — `user_id FK`, `code_hash bytea NOT NULL`, `used_at`; UNIQUE `(user_id, code_hash)`.

### 3.2 Tenant, membership, settings

**schools** (global table with RLS §2.3)
| Column | Type | Constraints |
|---|---|---|
| name | text | NOT NULL 2–150 |
| slug | text | NOT NULL UNIQUE, `^[a-z0-9-]{3,63}$` |
| status | school_status | NOT NULL DEFAULT `pending` |
| timezone | text | NOT NULL DEFAULT `Asia/Dhaka` (IANA) |
| locale | text | NOT NULL DEFAULT `bn` |
| currency | char(3) | NOT NULL DEFAULT `BDT` |
| created_by | uuid | NOT NULL FK users |
| suspended_at / suspended_reason | timestamptz / text | |
| version | int | **v** |
Indexes: unique(slug); `(status, created_at DESC)`. Also `UNIQUE (id)` is the PK; tenants reference `schools(id)`.

**school_settings** — `school_id uuid PRIMARY KEY FK schools`, `attendance_edit_window_hours int NOT NULL DEFAULT 24 CHECK (0..720)`, `allow_payment_self_verify bool NOT NULL DEFAULT false`, `student_code_format text NOT NULL DEFAULT 'YYYY-NNNN'`, `cancelled_sessions_count_in_percentage bool NOT NULL DEFAULT false`, `storage_quota_bytes bigint NOT NULL DEFAULT 5368709120`, `default_grading_scale_id uuid`, `version` **v**. Standard RLS (`school_id`).

**school_memberships** — tenant table; `user_id FK users`, `role role_key NOT NULL`, `status membership_status NOT NULL DEFAULT 'active'`, `invited_by uuid`. UNIQUE `(school_id, user_id)`; index `(user_id, status)`, `(school_id, role, status)`.

**user_invitations** — tenant; `email text NOT NULL (lower)`, `role role_key NOT NULL`, `token_hash bytea NOT NULL UNIQUE`, `invited_by FK users`, `expires_at NOT NULL`, `accepted_at`, `revoked_at`. **Partial UNIQUE `(school_id, email) WHERE accepted_at IS NULL AND revoked_at IS NULL`**.

**number_sequences** — tenant; `key text NOT NULL` (`student_code`, `invoice`, `receipt`, `admission`), `scope text NOT NULL DEFAULT ''` (e.g. year), `next_value bigint NOT NULL DEFAULT 1`; PK `(school_id, key, scope)`. Function `app.next_number(school uuid, key text, scope text) RETURNS bigint` performs `INSERT … ON CONFLICT DO UPDATE SET next_value = next_value + 1 RETURNING next_value - 1` (race-safe, gap-tolerant).

### 3.3 Academic structure (tenant; all with `UNIQUE (school_id, id)`)

**academic_years** — `name text NOT NULL`, `starts_on date NOT NULL`, `ends_on date NOT NULL`, `status academic_year_status NOT NULL DEFAULT 'planned'`, `is_current bool NOT NULL DEFAULT false`. CHECKs: `starts_on < ends_on`. UNIQUE `(school_id, name)`; **partial UNIQUE `(school_id) WHERE is_current`**; **`EXCLUDE USING gist (school_id WITH =, daterange(starts_on, ends_on, '[]') WITH &&)`** (no overlapping years).

**classes** — `name`, `code text NOT NULL`, `sort_order int NOT NULL DEFAULT 0`, `is_active bool NOT NULL DEFAULT true`. UNIQUE `(school_id, code)`, `(school_id, name)`.

**sections** — `class_id uuid NOT NULL`, `name`, `capacity int CHECK (capacity > 0)`, `is_active`. FK `(school_id, class_id) → classes(school_id, id)`. UNIQUE `(school_id, class_id, name)`. Index `(school_id, class_id)`.

**subjects** — `name`, `code`, `is_active`. UNIQUE `(school_id, code)`.

**class_subjects** — PK `(school_id, class_id, subject_id)`; composite FKs to classes and subjects.

### 3.4 People

**students** (**v**; soft-delete)
| Column | Type | Constraints |
|---|---|---|
| student_code | text | NOT NULL; **UNIQUE (school_id, student_code)** (permanent reservation) |
| full_name | text | NOT NULL 1–150 |
| date_of_birth | date | `CHECK (date_of_birth < CURRENT_DATE)` |
| gender | gender | NOT NULL DEFAULT `unspecified` |
| phone / address | text | optional |
| status | person_status | NOT NULL DEFAULT `active` |
| admitted_on | date | |
| photo_file_id | uuid | FK `(school_id, photo_file_id) → file_assets` |
| deleted_at | timestamptz | |
Indexes: `(school_id, status, full_name)`; trigram GIN on `full_name gin_trgm_ops` and `student_code gin_trgm_ops` (both with `school_id` prefix via btree_gin or filtered by RLS); `(school_id, admitted_on DESC, id DESC)`; `(school_id, date_of_birth, lower(full_name))` for duplicate detection.

**guardians** — `full_name`, `phone`, `email`, `address`, `deleted_at`. Indexes `(school_id, phone)`, trigram on `full_name`.

**student_guardians** — `student_id`, `guardian_id`, `relation text NOT NULL`, `is_primary bool NOT NULL DEFAULT false`. PK `(student_id, guardian_id)`; composite FKs; **partial UNIQUE `(student_id) WHERE is_primary`**; index `(school_id, guardian_id)`.

**teachers** (**v**; soft-delete) — `employee_code text NOT NULL`, `full_name`, `phone`, `email`, `joined_on date`, `status` (`active|inactive`), `user_id uuid NULL FK users`, `photo_file_id`, `deleted_at`. UNIQUE `(school_id, employee_code)`; **partial UNIQUE `(school_id, user_id) WHERE user_id IS NOT NULL`**; trigram on `full_name`.

**student_enrollments** (**v**) — `student_id`, `academic_year_id`, `class_id`, `section_id` NULL, `roll_no int CHECK (roll_no > 0)`, `status enrollment_status NOT NULL DEFAULT 'active'`, `started_on date`, `ended_on date`, `promoted_from_enrollment_id uuid NULL`. Composite FKs to students/years/classes/sections. **Partial UNIQUE `(school_id, student_id, academic_year_id) WHERE status = 'active'`**; **partial UNIQUE `(school_id, academic_year_id, section_id, roll_no) WHERE status='active' AND section_id IS NOT NULL AND roll_no IS NOT NULL`**; indexes `(school_id, academic_year_id, class_id, section_id, status)`, `(school_id, student_id, academic_year_id)`. History is never overwritten.

**teacher_assignments** — `teacher_id`, `academic_year_id`, `class_id`, `section_id` NULL, `subject_id` NULL, `is_class_teacher bool NOT NULL DEFAULT false`, `is_active bool NOT NULL DEFAULT true`. **UNIQUE NULLS NOT DISTINCT `(school_id, teacher_id, academic_year_id, class_id, section_id, subject_id)`**; index `(school_id, teacher_id, is_active)`.

### 3.5 Admissions & promotion

**admission_applications** (**v**) — `application_no text NOT NULL`, `applicant_name`, `date_of_birth date`, `gender`, `guardian_name`, `guardian_phone`, `guardian_email`, `previous_school text`, `target_academic_year_id`, `target_class_id`, `target_section_id NULL`, `status admission_status NOT NULL DEFAULT 'draft'`, `submitted_at`, `reviewed_by FK users`, `reviewed_at`, `decision_note text` (required by CHECK when `status='rejected'`), `student_id uuid NULL` (set on approval; UNIQUE per school when not null), `created_by FK users`. UNIQUE `(school_id, application_no)`; indexes `(school_id, status, created_at DESC)`, trigram on `applicant_name`, `(school_id, guardian_phone)`.

**promotion_runs** — `from_academic_year_id`, `to_academic_year_id`, `from_class_id`, `to_class_id`, `status text CHECK in ('previewed','executed','failed')`, `idempotency_key text`, `created_by`, `executed_at`, `counts jsonb` (summary numbers only). UNIQUE `(school_id, idempotency_key)` when not null.
**promotion_run_items** — `run_id`, `student_id`, `from_enrollment_id`, `to_enrollment_id NULL`, `outcome promotion_outcome NOT NULL`, `message text`. UNIQUE `(run_id, student_id)`.

### 3.6 Attendance

**attendance_sessions** (**v**) — `academic_year_id`, `class_id`, `section_id`, `subject_id NULL`, `period_no smallint NULL`, `session_date date NOT NULL`, `status attendance_session_status NOT NULL DEFAULT 'draft'`, `taken_by FK users`, `finalized_at`, `finalized_by`, `reopened_reason text`. **UNIQUE NULLS NOT DISTINCT `(school_id, section_id, session_date, period_no, subject_id)`**; indexes `(school_id, session_date DESC, class_id)`, `(school_id, section_id, session_date)`.

**attendance_records** — `session_id`, `student_id`, `enrollment_id`, `status attendance_status NOT NULL`, `note text`, `marked_by FK users`. **UNIQUE `(school_id, session_id, student_id)`**; indexes `(school_id, student_id, session_id)`, `(school_id, session_id, status)`. Composite FKs. Rule (service + test): student's active enrollment must match the session's section.

### 3.7 Fees & payments

**fee_types** — `name`, `code`, `is_active`; UNIQUE `(school_id, code)`.
**fee_structures** (**v**) — `academic_year_id`, `class_id NULL` (null = all classes), `fee_type_id`, `amount numeric(12,2) NOT NULL CHECK (amount >= 0)`, `frequency fee_frequency NOT NULL`, `due_day smallint CHECK (1..28)`, `is_active`. UNIQUE NULLS NOT DISTINCT `(school_id, academic_year_id, class_id, fee_type_id, frequency)`.

**student_invoices** (**v**, never deleted)
| Column | Type | Constraints |
|---|---|---|
| invoice_no | text | NOT NULL, **UNIQUE (school_id, invoice_no)** |
| student_id, enrollment_id, academic_year_id | uuid | composite FKs |
| fee_type_id, fee_structure_id | uuid | structure NULL for manual |
| description | text | |
| amount_due | numeric(12,2) | NOT NULL `CHECK (>= 0)` |
| discount | numeric(12,2) | NOT NULL DEFAULT 0, `CHECK (discount >= 0 AND discount <= amount_due)` |
| waiver_reason | text | required (CHECK) when `discount > 0` |
| due_date | date | NOT NULL |
| status | invoice_status | NOT NULL DEFAULT `open` (maintained by service in-transaction; verified by tests) |
| voided_at / voided_by / void_reason | | `void_reason` required when `status='void'` |
| created_by | uuid FK users | |
Indexes: `(school_id, student_id, status)`, `(school_id, due_date, status)`, `(school_id, academic_year_id, fee_type_id)`, `(school_id, created_at DESC, id DESC)`. Generation idempotency: **partial UNIQUE `(school_id, enrollment_id, fee_structure_id, due_date) WHERE fee_structure_id IS NOT NULL`** (prevents duplicate generated invoices; manual invoices have a NULL structure and are not constrained).

**payments** (**v**, never deleted)
| Column | Type | Constraints |
|---|---|---|
| receipt_no | text | NOT NULL, UNIQUE `(school_id, receipt_no)` |
| student_id | uuid | composite FK |
| amount | numeric(12,2) | NOT NULL `CHECK (amount > 0)` |
| method | payment_method | NOT NULL |
| reference | text | txn/bank ref; optional |
| paid_on | date | NOT NULL |
| status | payment_status | NOT NULL DEFAULT `recorded` |
| recorded_by | uuid FK users | NOT NULL |
| verified_by / verified_at | | NOT NULL together when `status='verified'` |
| self_verify_override | bool | NOT NULL DEFAULT false |
| rejected_reason, void_reason, voided_by, voided_at | | reason required for rejected/voided (CHECK) |
CHECK `(verified_by IS NULL OR verified_by <> recorded_by OR self_verify_override)`. Indexes `(school_id, status, paid_on DESC)`, `(school_id, student_id, paid_on DESC)`, `(school_id, created_at DESC, id DESC)`, `(school_id, reference) WHERE reference IS NOT NULL`.

**payment_allocations** (never deleted) — `payment_id`, `invoice_id`, `amount numeric(12,2) NOT NULL CHECK (amount > 0)`, `created_by`, `reversed_at`, `reversed_by`. Created **when the payment is verified**; reversed (not deleted) when voided. **Partial UNIQUE `(school_id, payment_id, invoice_id) WHERE reversed_at IS NULL`**; indexes `(school_id, invoice_id) WHERE reversed_at IS NULL`, `(school_id, payment_id)`. Invariants (service, inside `SERIALIZABLE`/row-locked txn, plus tests): Σ active allocations of a payment ≤ payment.amount; Σ active allocations of an invoice ≤ `amount_due − discount`.
*Overpayment policy (assumption — confirm with PO):* surplus stays as **unallocated credit** shown in the student ledger; no refund workflow in MVP.

### 3.8 Exams & results

**grading_scales** (**v**) — `name`, `is_default bool`; UNIQUE `(school_id, name)`; partial UNIQUE `(school_id) WHERE is_default`.
**grading_scale_bands** — `scale_id`, `min_percent numeric(5,2)`, `max_percent numeric(5,2)`, `grade_label text`, `grade_point numeric(3,2)`, `is_pass bool`; CHECK `min_percent <= max_percent`; **`EXCLUDE USING gist (scale_id WITH =, numrange(min_percent, max_percent, '[]') WITH &&)`**.

**exams** (**v**) — `academic_year_id`, `class_id`, `name`, `grading_scale_id`, `starts_on`, `ends_on` (CHECK ≤), `status exam_status NOT NULL DEFAULT 'draft'`, `published_at`, `published_by`. UNIQUE `(school_id, academic_year_id, class_id, name)`; index `(school_id, academic_year_id, class_id, status)`.
**exam_subjects** — `exam_id`, `subject_id`, `max_marks numeric(6,2) CHECK (> 0)`, `pass_marks numeric(6,2)` (CHECK `0 <= pass_marks <= max_marks`), `exam_date date`. UNIQUE `(exam_id, subject_id)`.
**exam_marks** (**v**, never deleted) — `exam_subject_id`, `student_id`, `enrollment_id`, `status mark_status NOT NULL DEFAULT 'present'`, `marks_obtained numeric(6,2) CHECK (>= 0)`, `entered_by`. UNIQUE `(exam_subject_id, student_id)`; CHECK `(status <> 'present' OR marks_obtained IS NOT NULL)`; **trigger `exam_marks_max_check`**: `marks_obtained <= exam_subjects.max_marks`, and parent exam must not be `published` unless the write comes from the correction path (`SET LOCAL app.allow_published_correction='on'`). Index `(school_id, student_id)`.
**exam_results** (never deleted) — `exam_id`, `student_id`, `enrollment_id`, `total_marks numeric(8,2)`, `percentage numeric(5,2)`, `grade_label`, `grade_point numeric(3,2)`, `is_pass bool`, `rank int NULL`, `scale_snapshot jsonb NOT NULL` (bands used — protects published results from later scale edits), `calculated_at`, `published_at`. UNIQUE `(exam_id, student_id)`; index `(school_id, exam_id, percentage DESC)`.
**result_corrections** (never deleted) — `exam_id`, `student_id`, `exam_subject_id`, `old_marks`, `new_marks`, `reason text NOT NULL CHECK (length(reason) >= 5)`, `corrected_by`. Index `(school_id, exam_id, created_at DESC)`.

### 3.9 Communication

**notices** (**v**; soft-delete) — `title text NOT NULL 1–200`, `body text NOT NULL` (plain text / limited Markdown; **never stored or rendered as raw HTML**), `status notice_status NOT NULL DEFAULT 'draft'`, `audience_type notice_audience_type NOT NULL DEFAULT 'all'`, `publish_at timestamptz`, `published_at`, `published_by`, `expires_at`, `is_pinned bool NOT NULL DEFAULT false`, `created_by`, `deleted_at`. Feed index: `(school_id, published_at DESC, id DESC) WHERE status='published' AND deleted_at IS NULL`.
**notice_audience** — `notice_id`, `role role_key NULL`, `class_id NULL`; CHECK exactly one of (`role`,`class_id`) is NOT NULL; index `(school_id, notice_id)`, `(school_id, class_id)`.
**notice_reads** — PK `(notice_id, user_id)`, `read_at`, composite FK; index `(school_id, user_id)`.

### 3.10 Files, governance, operations

**file_assets** (**v**; soft-delete)
| Column | Type | Constraints |
|---|---|---|
| storage_key | text | NOT NULL UNIQUE (random, never user-derived; disk path under `STORAGE_LOCAL_DIR` — ADR-013) |
| original_name | text | sanitised display name |
| mime_type | text | NOT NULL, **detected** MIME in allowlist |
| bytes | bigint | NOT NULL `CHECK (bytes > 0)` |
| width / height | int | images only |
| checksum_sha256 | bytea | NOT NULL |
| kind | file_kind | NOT NULL |
| linked_entity_type / linked_entity_id | text / uuid | polymorphic link (e.g. `student`, `notice`); both null or both set |
| status | file_status | NOT NULL DEFAULT `pending` |
| uploaded_by | uuid FK users | NOT NULL |
| deleted_at / purge_after | timestamptz | purge job removes bytes after retention |
Indexes: `(school_id, linked_entity_type, linked_entity_id) WHERE deleted_at IS NULL`, `(school_id, checksum_sha256)`, `(status, created_at) WHERE status IN ('pending','processing')` (orphan cleanup), `(school_id, created_at DESC)` for quota sums.
**file_asset_variants** — `file_id`, `label text` (`96`,`256`,`512`), `storage_key UNIQUE`, `bytes`, `width`, `height`; UNIQUE `(file_id, label)`.

**audit_logs** (append-only) — `school_id uuid NULL` (platform events), `actor_user_id uuid NULL`, `actor_role text`, `action text NOT NULL` (dotted, e.g. `payment.verify`), `target_type text`, `target_id uuid`, `summary jsonb NOT NULL DEFAULT '{}'` (field names/IDs only; **no secrets, no raw PII**), `ip inet`, `request_id text`, `created_at`. No `updated_at`. Trigger `app.deny_mutation()` raises on `UPDATE/DELETE`. Indexes: `(school_id, created_at DESC, id DESC)`, `(school_id, action, created_at DESC)`, `(school_id, actor_user_id, created_at DESC)`, `(school_id, target_type, target_id)`. Post-MVP: monthly range partitioning.

**idempotency_keys** — `user_id`, `endpoint text`, `key text`, `request_hash bytea NOT NULL`, `status_code int`, `response_body jsonb`, `locked_at`, `expires_at NOT NULL` (24 h). UNIQUE `(school_id, user_id, endpoint, key)`; index `(expires_at)`.

**report_exports** — `requested_by FK users`, `report_type text`, `filters jsonb NOT NULL`, `format text NOT NULL DEFAULT 'csv'`, `status export_status NOT NULL DEFAULT 'processing'`, `row_count int`, `file_id uuid NULL`, `completed_at`, `expires_at`. Index `(school_id, created_at DESC, id DESC)`.

## 4. Views (`WITH (security_invoker = true)` so RLS applies to the caller)

```sql
CREATE VIEW invoice_balances WITH (security_invoker = true) AS
SELECT i.school_id, i.id AS invoice_id,
       i.amount_due - i.discount AS payable,
       COALESCE(SUM(a.amount) FILTER (WHERE a.reversed_at IS NULL AND p.status = 'verified'), 0) AS paid,
       (i.amount_due - i.discount)
         - COALESCE(SUM(a.amount) FILTER (WHERE a.reversed_at IS NULL AND p.status = 'verified'), 0) AS outstanding
FROM student_invoices i
LEFT JOIN payment_allocations a ON a.invoice_id = i.id AND a.school_id = i.school_id
LEFT JOIN payments p ON p.id = a.payment_id AND p.school_id = a.school_id
WHERE i.status <> 'void'
GROUP BY i.school_id, i.id, i.amount_due, i.discount;
```
Also `payment_unallocated(payment_id, unallocated)` = `amount − Σ active allocations`. These are the **only** source for outstanding/paid numbers — clients never send balances.

## 5. Triggers & functions

| Name | On | Purpose |
|---|---|---|
| `app.set_updated_at()` | every table with `updated_at` | maintain timestamp |
| `app.deny_mutation()` | `audit_logs` (UPDATE, DELETE) | immutability even for the owner role |
| `exam_marks_max_check` | `exam_marks` BEFORE INSERT/UPDATE | marks ≤ max; published guard |
| `app.next_number()` | function | per-school sequential numbers |
| `app.find_invitation()` | function (SECURITY DEFINER) | token lookup before tenant context |
| `app.purge_expired()` | called by cron (P2-13) | delete expired sessions/OTPs/reset tokens/oauth states (expiry + 7 days) and expired idempotency keys; advisory-locked by the scheduler |
| `app.apply_tenant_isolation(regclass)` | migration helper | ENABLE + FORCE RLS and create the §2.2 `tenant_isolation` + `platform_read` policies for one tenant table (`SELECT app.apply_tenant_isolation('public.<table>')`); EXECUTE revoked from PUBLIC and `sms_app` (P1-07) |

## 6. Auth & RLS request flow (normative)

```text
Browser ──cookie sms_sid──▶ NestJS
 1  SessionGuard:  token → sha256 → SELECT … FROM auth_sessions WHERE token_hash=$1   (global table, no RLS)
                   reject if revoked_at / now() > idle_expires_at / absolute_expires_at / user.status<>'active'
                   UPDATE last_seen_at, idle_expires_at (sliding, throttled to ≥ 1 write / 60 s)
 2  TenantGuard:   school = session.active_school_id
                   SELECT role,status FROM school_memberships            ← runs with context {userId} only
                        WHERE user_id=$user AND school_id=$school        (policy: user_id = app.current_user_id())
                   reject unless membership.status='active' AND school.status='active'
                   fill CLS {userId, schoolId, role, platformMode:false}
                   (Super Admin support mode: platformMode=true, schoolId=<target>, READ-ONLY policies, audited)
 3  PermissionGuard: ROLE_PERMISSIONS[role] ∋ required permission
 4  Repository call → forTenant(ctx) wraps every statement:
        BEGIN;
        SELECT set_config('app.current_school_id', :school, true),   -- true = transaction-local
               set_config('app.current_user_id',   :user,   true),
               set_config('app.platform_mode',     'off',   true);
        <the actual query — RLS filters rows by school_id = app.current_school_id()>
        COMMIT;
 5  Response → audit row (same context) → envelope
```

**Sign-up transaction** (no school context yet): generate `school_id` in the app; open one transaction; `set_config('app.current_user_id', newUser)` and `set_config('app.current_school_id', school_id)`; insert `users` → `password_credentials` → `schools (created_by = user)` → `school_settings` → `school_memberships(role=school_admin)` → default `grading_scales` → OTP row; commit; send email after commit.

**Login:** verify credentials (global tables) → create `auth_sessions` (rotate any previous token) → if exactly one active membership set `active_school_id` → return `me` (user, memberships, permissions for active role).

**Google:** `GET /auth/google` creates `oauth_flow_states` (PKCE verifier encrypted, state/nonce hashed) → redirect → callback validates state (single-use) + ID token (iss, aud, exp, nonce, `email_verified`) → find by `(provider, sub)`; else link only if no existing account or the existing account's email is verified → set `email_verified_at` if null (Google verified) → create session.

**Password reset:** `POST /auth/forgot-password` always 202; if user exists store hashed token (≤ 30 min) → email link → `POST /auth/reset-password {token, password}` verifies hash + expiry + unused → updates credential, marks used, revokes **all** sessions, emails notification.

**Suspension:** setting `memberships.status='suspended'` or `schools.status='suspended'` or `users.status='disabled'` also sets `auth_sessions.revoked_at` for affected sessions in the same transaction.

## 7. Prisma mapping notes
- Generator `prisma-client` with `output = "../src/generated/prisma"`, `moduleFormat = "esm"` (verify option name in `P0-14`); datasource URL comes from `prisma.config.ts` (Prisma 7); use `@prisma/adapter-pg`.
- Native types: `@db.Uuid`, `@db.Timestamptz(6)`, `@db.Date`, `@db.Decimal(12,2)`, `@db.Char(3)`, `@db.Inet`, `Bytes` for hashes. PK default `@default(dbgenerated("uuidv7()"))`.
- Composite relations: `@relation(fields: [schoolId, classId], references: [schoolId, id])` with `@@unique([schoolId, id])` on parents.
- **Not representable in Prisma → raw SQL migration files, listed in `docs/DATABASE.md` "custom objects" allow-list:** partial unique indexes, `EXCLUDE` constraints, CHECKs, trigram/GIN indexes, RLS/policies/grants, triggers, functions, views. CI job `schema-drift`: apply all migrations to an empty DB, run `prisma migrate diff`, fail on any diff *not* in the allow-list.
- Search queries on trigram indexes use parameterised `ILIKE '%' || $1 || '%'` with escaped wildcards via `$queryRaw` in the repository (the one place raw SQL is allowed, always inside `forTenant`).

## 8. Retention & deletion (defaults; confirm D-8)
Sessions/OTP/reset/oauth states purged on expiry (+7 d). Idempotency keys 24 h. Files: soft-delete → purge after 30 d. Students/teachers: soft-delete only; hard erase workflow (legal request) is a documented manual procedure that preserves financial/result integrity by anonymising person rows. Audit logs: retain ≥ 12 months. Backups: encrypted, restore rehearsed before launch.

## 9. Seed data (dev/test only)
Seed refuses to run when `NODE_ENV=production`. Creates: 1 Super Admin, 2 schools (A,B) each with admin/teacher/accountant, a current academic year, 3 classes × 2 sections, 30 students each, sample invoices/payments, default grading scale — enough for the cross-tenant tests.
