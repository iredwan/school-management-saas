# DATABASE — Custom objects allow-list & drift gate

> **Read order:** supporting document (created by **P1-09**; listed in `05_Schema.md` §7 and `04_TRD.md` §10).
> **Authority:** `05_Schema.md` is the schema contract; this file is the **allow-list** of database
> objects that Prisma cannot express and that therefore live as hand-written SQL inside the migration
> files. CI job **`schema-drift`** fails when the database contains a custom object that is not listed here,
> or when an allow-list entry no longer exists.

## 1. How the drift gate works

```bash
# Local (uses SCHEMA_DRIFT_DATABASE_URL, or POSTGRES_USER/POSTGRES_PASSWORD against localhost:5432)
npm run schema:drift -w backend
```

`backend/scripts/schema-drift.mjs` (CI job `schema-drift`, `.github/workflows/ci.yml`):

1. Creates two **throwaway** databases on the admin connection (`SCHEMA_DRIFT_DATABASE_URL`;
   the local fallback uses the dev stack's `POSTGRES_*` credentials). Both are dropped in `finally`.
   On a fresh CI cluster the script also creates the roles `sms_owner` and `sms_app` (`NOLOGIN`)
   because the P1-05 grants migration references them by name. Production never runs this script.
2. **Database A** — runs `prisma migrate deploy` (all migrations, from empty).
3. **Database B** — applies the DDL generated from `schema.prisma` alone
   (`prisma migrate diff --from-empty --to-schema prisma/schema.prisma --script`).
4. Runs `prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script --exit-code`
   against Database A. Prisma-modeled objects (tables, columns, enums, foreign keys, plain indexes) must
   match `schema.prisma`; a non-empty diff is only accepted when every statement references an allow-listed object.
5. Compares the **custom-object inventory** of Database A minus Database B:
   extensions, the `app` schema, functions, partial/expression indexes, `CHECK` constraints,
   `EXCLUDE` constraints, triggers, RLS flags, policies and views. Every object in the difference must
   appear in the allow-list block below (§4), and every allow-list entry must still exist.
   An object present in both databases with a different definition (e.g. an index whose columns changed)
   is reported as drift.

The same run also fails when a schema.prisma-declared object is missing from the migrations, or when the
allow-list holds a stale entry. When a later task introduces a new custom object (trigger, CHECK, partial
index, RLS policy, function, view) its migration **must** add the object's key to §4 in the same commit.

## 2. Roles & privileges (documented, verified by integration tests)

| Object / rule | Where | Notes |
|---|---|---|
| `sms_owner` (migrations, owns all objects) and `sms_app` (runtime, `NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`) | `init/00-roles.sh` locally (P0-06); provisioned outside migrations elsewhere | Migrations never create roles or set passwords |
| `REVOKE ALL ON SCHEMA app FROM PUBLIC`, `GRANT USAGE ON SCHEMA public, app TO sms_app` | migration `20261219104019_roles_grants_and_domain_enums` (P1-05) | `sms_app` cannot run DDL (proven in `roles-grants.spec.ts`) |
| `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO sms_app` + sequences + `app` function `EXECUTE` | P1-05 migration | plus `ALTER DEFAULT PRIVILEGES FOR ROLE sms_owner` for future tables/sequences/functions |
| `REVOKE UPDATE, DELETE, TRUNCATE ON audit_logs FROM sms_app` | migration `20261219124003_audit_idempotency_and_report_exports` (P1-06) | deferred P1-05 revoke; `audit_logs` is append-only |
| `app.apply_tenant_isolation(regclass)` EXECUTE revoked from PUBLIC and `sms_app` | migration `20261219142913_rls_policies` (P1-07) | migration-only DDL helper; the runtime role can never call it |
| `app.next_number(uuid, text, text)` EXECUTE revoked from PUBLIC, granted to `sms_app` | migration `20261219094846_schools_and_tenant_models` (P1-04) | invoker-rights so RLS applies |
| `app.find_invitation(bytea)` EXECUTE revoked from PUBLIC, granted to `sms_app` | migration `20261224010000_find_invitation` (P5-04) | SECURITY DEFINER invitation lookup before tenant context; toggles `platform_mode` transaction-locally and restores it (same pattern as `purge_expired`) |
| `app.purge_expired()` EXECUTE revoked from PUBLIC, granted to `sms_app` | migrations `20261223120000_purge_expired` + `20261223120100_purge_expired_platform_gate` (P2-13) | invoker-rights; deletes only expired rows (7-day grace on auth tables; expired idempotency keys via the `purge_expired` DELETE policy after toggling `platform_mode` transaction-locally for SELECT visibility) |
| `REVOKE DELETE, TRUNCATE ON student_invoices, payments, payment_allocations FROM sms_app` | migration `20261224121305_fees_payments` (P10-01) | deferred P1-05 revoke; financial rows are never hard-deleted |
| `REVOKE DELETE, TRUNCATE ON exam_results, exam_marks, result_corrections FROM sms_app` | migration `20261224130520_exams_results` (P11-01) | deferred P1-05 revoke; result rows are never hard-deleted |
| `app.exam_marks_guard()` EXECUTE revoked from PUBLIC and `sms_app` | migration `20261224130520_exams_results` (P11-01) | trigger function for `exam_marks_max_check` (marks ≤ max; published marks locked unless `app.allow_published_correction = 'on'`) |

Grants are not enumerated in the machine allow-list (they are not catalog objects); the privilege boundary is
asserted by `backend/test/integration/roles-grants.spec.ts` and `rls.spec.ts`.

## 3. Custom object groups (explained)

| Group | Count | Introduced by | Purpose |
|---|---|---|---|
| Extensions `btree_gist`, `pg_trgm` | 2 | `20261123000000_init_extensions_and_functions` (P1-01) | exclusion constraints, fuzzy search indexes (future tables) |
| `EXCLUDE` constraints | 1 | P7-01 (`academic_years_no_overlap`) | academic-year date ranges cannot overlap inside a school (US-010) |
| Schema `app` + 9 functions | 10 | P1-01 (`current_school_id`, `current_user_id`, `platform_mode`, `set_updated_at`, `deny_mutation`), P1-04 (`next_number`), P1-07 (`apply_tenant_isolation`), P2-13 (`purge_expired`), P5-04 (`find_invitation`) | RLS context readers, timestamp trigger, audit immutability, per-school sequences, RLS helper, expired-row housekeeping |
| `CHECK` constraints | 49 | P1-03 (users, oauth_accounts, email OTP), P1-04 (schools, school_settings, user_invitations), P1-06 (audit_logs), P6-01 (file_assets, file_asset_variants), P7-01 (academic_years, sections), P8-01 (students, guardians, student_enrollments, teachers, admission_applications, promotion_runs), P10-01 (fee_structures, student_invoices, payments, payment_allocations), P11-01 (grading_scale_bands, exams, exam_subjects, exam_marks, result_corrections), P13-02 (`file_assets_mime_type_allowlist_check` gains `text/csv` for server-generated report exports — user uploads still cannot produce it) | lower-case emails, name/slug/locale formats, attendance window, audit action/summary shape, date range, positive capacity/roll, teacher status domain, rejection note, promotion status domain, discount ≤ due, waiver/void reasons, verifier rule, band percent range, exam dates, max/pass marks, marks ≥ 0, present requires marks, correction reason length |
| Partial indexes | 19 | P1-03 (`users_platform_role_idx`, `auth_sessions_user_active_idx`, `email_verification_otps_user_active_key`), P1-04 (`user_invitations_school_email_pending_key`), P6-01 (`file_assets_school_linked_idx`, `file_assets_orphan_idx`), P7-01 (`academic_years_one_current_key`), P8-01 (`student_guardians_one_primary_key`, `student_enrollments_active_year_key`, `student_enrollments_section_roll_key`, `teachers_school_user_key`, `admission_applications_student_key`, `promotion_runs_idempotency_key`) · P9-01 (`attendance_sessions_unique_slot_key` — `NULLS NOT DISTINCT`), P11-01 (`grading_scales_one_default_key`), P12-01 (`notices_feed_idx`) | one active OTP per user, one pending invitation per school+email, Super Admin lookup, active sessions, one current academic year, one primary guardian, one active enrollment per year, unique roll per section, one teacher profile per user, one student per approved application, one run per idempotency key |
| Trigram / expression indexes (P8-01) | 7 | P8-01 (`students_full_name_trgm_idx`, `students_student_code_trgm_idx`, `students_duplicate_idx`, `guardians_full_name_trgm_idx`, `teachers_full_name_trgm_idx`, `admission_applications_applicant_name_trgm_idx`, `teacher_assignments_unique_scope_key`) | pg_trgm search indexes (Business Spec §7.3 student/teacher search), duplicate-suspect index, `NULLS NOT DISTINCT` assignment scope |
| Triggers | 50 | P1-03/P1-04/P1-06/P6-01/P7-01/P8-01/P9-01/P10-01/P11-01 (`*_set_updated_at`, 47 tables with `updated_at`), P1-06 (`audit_logs_deny_mutation`), P11-01 (`exam_marks_max_check`) | maintain `updated_at`; block UPDATE/DELETE on `audit_logs` for every role; marks ≤ max + published-marks lock (`app.allow_published_correction = 'on'` opt-in) |
| Views | 2 | P10-01 (`invoice_balances`, `payment_unallocated`) | server-computed payable/paid/outstanding and unallocated credit (05_Schema §4) |
| RLS flags + policies | 41 tables / 85 policies | P1-07, P2-13, P6-01, P7-01, P8-01, P9-01, P10-01, P11-01 | `tenant_isolation` + `platform_read` for the standard tenant tables (plus `idempotency_keys.purge_expired` DELETE for already-expired rows only — P2-13); special policies for `schools`, `school_memberships`, `audit_logs` (05_Schema §2.3) |

Deferred custom objects (add them here when their migration lands): trigram GIN indexes on the new
search tables (none added by P11).

## 4. Allow-list (parsed by `backend/scripts/schema-drift.mjs`)

Keys are `kind:schema.object` (`.table.object` for table-bound objects; functions include identity argument
types). Add a key in the same commit as the migration that creates the object; never list Prisma-managed
objects (plain indexes, FKs, tables, columns, enums) — those are checked by `prisma migrate diff`.

<!-- schema-drift:allowlist:start -->
# extensions (P1-01)
extension:btree_gist
extension:pg_trgm

# app schema + functions (P1-01, P1-04, P1-07)
schema:app
function:app.current_school_id()
function:app.current_user_id()
function:app.platform_mode()
function:app.set_updated_at()
function:app.deny_mutation()
function:app.next_number(uuid,text,text)
function:app.apply_tenant_isolation(regclass)
function:app.purge_expired()
function:app.find_invitation(bytea)
function:app.exam_marks_guard()

# partial indexes (P1-03, P1-04)
index:public.users_platform_role_idx
index:public.auth_sessions_user_active_idx
index:public.email_verification_otps_user_active_key
index:public.user_invitations_school_email_pending_key
# partial indexes (P6-01)
index:public.file_assets_school_linked_idx
index:public.file_assets_orphan_idx
# partial indexes (P7-01)
index:public.academic_years_one_current_key

# CHECK constraints (P1-03)
check:public.users.users_email_lower_check
check:public.users.users_name_length_check
check:public.users.users_locale_check
check:public.oauth_accounts.oauth_accounts_provider_check
# CHECK constraints (P1-04)
check:public.schools.schools_name_length_check
check:public.schools.schools_slug_format_check
check:public.schools.schools_locale_check
check:public.school_settings.school_settings_attendance_edit_window_check
check:public.user_invitations.user_invitations_email_lower_check
# CHECK constraints (P1-06)
check:public.audit_logs.audit_logs_action_format_check
check:public.audit_logs.audit_logs_summary_object_check
# CHECK constraints (P6-01)
check:public.file_assets.file_assets_bytes_positive_check
check:public.file_assets.file_assets_mime_type_allowlist_check
check:public.file_assets.file_assets_link_pair_check
check:public.file_asset_variants.file_asset_variants_label_check
check:public.file_asset_variants.file_asset_variants_bytes_positive_check
check:public.file_asset_variants.file_asset_variants_dimensions_positive_check
# CHECK constraints (P7-01)
check:public.academic_years.academic_years_date_range_check
check:public.sections.sections_capacity_positive_check
# CHECK constraints (P8-01)
check:public.students.students_full_name_length_check
check:public.students.students_date_of_birth_past_check
check:public.guardians.guardians_full_name_length_check
check:public.student_enrollments.student_enrollments_roll_no_positive_check
check:public.student_enrollments.student_enrollments_date_range_check
check:public.teachers.teachers_status_check
check:public.admission_applications.admission_applications_rejection_note_check
check:public.promotion_runs.promotion_runs_status_check
# CHECK constraints (P10-01)
check:public.fee_structures.fee_structures_amount_check
check:public.fee_structures.fee_structures_due_day_check
check:public.student_invoices.student_invoices_amount_due_check
check:public.student_invoices.student_invoices_discount_check
check:public.student_invoices.student_invoices_waiver_reason_check
check:public.student_invoices.student_invoices_void_reason_check
check:public.payments.payments_amount_check
check:public.payments.payments_verifier_check
check:public.payments.payments_verified_fields_check
check:public.payments.payments_rejected_reason_check
check:public.payments.payments_void_reason_check
check:public.payment_allocations.payment_allocations_amount_check
# CHECK constraints (P11-01)
check:public.grading_scale_bands.grading_scale_bands_percent_range_check
check:public.exams.exams_date_range_check
check:public.exam_subjects.exam_subjects_max_marks_positive_check
check:public.exam_subjects.exam_subjects_pass_marks_range_check
check:public.exam_marks.exam_marks_marks_obtained_non_negative_check
check:public.exam_marks.exam_marks_present_requires_marks_check
check:public.result_corrections.result_corrections_reason_length_check

# CHECK constraints (P12-01)
check:public.notices.notices_title_length_check
check:public.notices.notices_body_not_blank_check
check:public.notice_audience.notice_audience_exactly_one_target_check

# EXCLUDE constraints (P7-01, P11-01)
exclusion:public.academic_years.academic_years_no_overlap
exclusion:public.grading_scale_bands.grading_scale_bands_no_overlap

# trigram / expression / partial indexes (P8-01)
index:public.students_full_name_trgm_idx
index:public.students_student_code_trgm_idx
index:public.students_duplicate_idx
index:public.guardians_full_name_trgm_idx
index:public.student_guardians_one_primary_key
index:public.student_enrollments_active_year_key
index:public.student_enrollments_section_roll_key
index:public.teachers_school_user_key
index:public.teachers_full_name_trgm_idx
index:public.teacher_assignments_unique_scope_key
index:public.admission_applications_student_key
index:public.admission_applications_applicant_name_trgm_idx
index:public.promotion_runs_idempotency_key
# attendance (P9-01)
index:public.attendance_sessions_unique_slot_key
# fees & payments (P10-01)
index:public.fee_structures_unique_scope_key
index:public.student_invoices_generated_unique_key
index:public.payment_allocations_active_unique_key
index:public.payment_allocations_invoice_active_idx
index:public.payments_reference_idx
# exams & results (P11-01)
index:public.grading_scales_one_default_key
# notices (P12-01)
index:public.notices_feed_idx

# updated_at triggers (P1-03)
trigger:public.users.users_set_updated_at
trigger:public.password_credentials.password_credentials_set_updated_at
trigger:public.oauth_accounts.oauth_accounts_set_updated_at
trigger:public.auth_sessions.auth_sessions_set_updated_at
trigger:public.email_verification_otps.email_verification_otps_set_updated_at
trigger:public.password_reset_tokens.password_reset_tokens_set_updated_at
trigger:public.oauth_flow_states.oauth_flow_states_set_updated_at
trigger:public.user_totp_credentials.user_totp_credentials_set_updated_at
trigger:public.user_recovery_codes.user_recovery_codes_set_updated_at
# updated_at triggers (P1-04)
trigger:public.schools.schools_set_updated_at
trigger:public.school_settings.school_settings_set_updated_at
trigger:public.school_memberships.school_memberships_set_updated_at
trigger:public.user_invitations.user_invitations_set_updated_at
trigger:public.number_sequences.number_sequences_set_updated_at
# audit immutability + updated_at triggers (P1-06)
trigger:public.audit_logs.audit_logs_deny_mutation
trigger:public.idempotency_keys.idempotency_keys_set_updated_at
trigger:public.report_exports.report_exports_set_updated_at
# updated_at triggers (P6-01)
trigger:public.file_assets.file_assets_set_updated_at
trigger:public.file_asset_variants.file_asset_variants_set_updated_at
# updated_at triggers (P7-01)
trigger:public.academic_years.academic_years_set_updated_at
trigger:public.classes.classes_set_updated_at
trigger:public.sections.sections_set_updated_at
trigger:public.subjects.subjects_set_updated_at
trigger:public.class_subjects.class_subjects_set_updated_at
# updated_at triggers (P8-01)
trigger:public.students.students_set_updated_at
trigger:public.guardians.guardians_set_updated_at
trigger:public.student_guardians.student_guardians_set_updated_at
trigger:public.student_enrollments.student_enrollments_set_updated_at
trigger:public.teachers.teachers_set_updated_at
trigger:public.teacher_assignments.teacher_assignments_set_updated_at
trigger:public.admission_applications.admission_applications_set_updated_at
trigger:public.promotion_runs.promotion_runs_set_updated_at
trigger:public.promotion_run_items.promotion_run_items_set_updated_at
# updated_at triggers (P9-01)
trigger:public.attendance_sessions.attendance_sessions_set_updated_at
trigger:public.attendance_records.attendance_records_set_updated_at
# updated_at triggers (P10-01)
trigger:public.fee_types.fee_types_set_updated_at
trigger:public.fee_structures.fee_structures_set_updated_at
trigger:public.student_invoices.student_invoices_set_updated_at
trigger:public.payments.payments_set_updated_at
trigger:public.payment_allocations.payment_allocations_set_updated_at
# updated_at + marks-guard triggers (P11-01)
trigger:public.grading_scales.grading_scales_set_updated_at
trigger:public.grading_scale_bands.grading_scale_bands_set_updated_at
trigger:public.exams.exams_set_updated_at
trigger:public.exam_subjects.exam_subjects_set_updated_at
trigger:public.exam_marks.exam_marks_set_updated_at
trigger:public.exam_results.exam_results_set_updated_at
trigger:public.result_corrections.result_corrections_set_updated_at
trigger:public.exam_marks.exam_marks_max_check

# updated_at triggers (P12-01)
trigger:public.notices.notices_set_updated_at
trigger:public.notice_audience.notice_audience_set_updated_at

# RLS flags: RLS enabled + forced (P1-07)
rls:public.school_settings
rls:public.user_invitations
rls:public.number_sequences
rls:public.idempotency_keys
rls:public.report_exports
rls:public.schools
rls:public.school_memberships
rls:public.audit_logs
rls:public.file_assets
rls:public.file_asset_variants
rls:public.academic_years
rls:public.classes
rls:public.sections
rls:public.subjects
rls:public.class_subjects
rls:public.students
rls:public.guardians
rls:public.student_guardians
rls:public.student_enrollments
rls:public.teachers
rls:public.teacher_assignments
rls:public.admission_applications
rls:public.promotion_runs
rls:public.promotion_run_items
rls:public.attendance_sessions
rls:public.attendance_records
rls:public.fee_types
rls:public.fee_structures
rls:public.student_invoices
rls:public.payments
rls:public.payment_allocations
rls:public.grading_scales
rls:public.grading_scale_bands
rls:public.exams
rls:public.exam_subjects
rls:public.exam_marks
rls:public.exam_results
rls:public.result_corrections
rls:public.notices
rls:public.notice_audience
rls:public.notice_reads

# RLS policies — standard §2.2 set (P1-07)
policy:public.school_settings.tenant_isolation
policy:public.school_settings.platform_read
policy:public.user_invitations.tenant_isolation
policy:public.user_invitations.platform_read
policy:public.number_sequences.tenant_isolation
policy:public.number_sequences.platform_read
policy:public.idempotency_keys.tenant_isolation
policy:public.idempotency_keys.platform_read
policy:public.idempotency_keys.purge_expired
policy:public.report_exports.tenant_isolation
policy:public.report_exports.platform_read
policy:public.file_assets.tenant_isolation
policy:public.file_assets.platform_read
policy:public.file_asset_variants.tenant_isolation
policy:public.file_asset_variants.platform_read
policy:public.academic_years.tenant_isolation
policy:public.academic_years.platform_read
policy:public.classes.tenant_isolation
policy:public.classes.platform_read
policy:public.sections.tenant_isolation
policy:public.sections.platform_read
policy:public.subjects.tenant_isolation
policy:public.subjects.platform_read
policy:public.class_subjects.tenant_isolation
policy:public.class_subjects.platform_read
policy:public.students.tenant_isolation
policy:public.students.platform_read
policy:public.guardians.tenant_isolation
policy:public.guardians.platform_read
policy:public.student_guardians.tenant_isolation
policy:public.student_guardians.platform_read
policy:public.student_enrollments.tenant_isolation
policy:public.student_enrollments.platform_read
policy:public.teachers.tenant_isolation
policy:public.teachers.platform_read
policy:public.teacher_assignments.tenant_isolation
policy:public.teacher_assignments.platform_read
policy:public.admission_applications.tenant_isolation
policy:public.admission_applications.platform_read
policy:public.promotion_runs.tenant_isolation
policy:public.promotion_runs.platform_read
policy:public.promotion_run_items.tenant_isolation
policy:public.promotion_run_items.platform_read
policy:public.attendance_sessions.tenant_isolation
policy:public.attendance_sessions.platform_read
policy:public.attendance_records.tenant_isolation
policy:public.attendance_records.platform_read
policy:public.fee_types.tenant_isolation
policy:public.fee_types.platform_read
policy:public.fee_structures.tenant_isolation
policy:public.fee_structures.platform_read
policy:public.student_invoices.tenant_isolation
policy:public.student_invoices.platform_read
policy:public.payments.tenant_isolation
policy:public.payments.platform_read
policy:public.payment_allocations.tenant_isolation
policy:public.payment_allocations.platform_read
policy:public.grading_scales.tenant_isolation
policy:public.grading_scales.platform_read
policy:public.grading_scale_bands.tenant_isolation
policy:public.grading_scale_bands.platform_read
policy:public.exams.tenant_isolation
policy:public.exams.platform_read
policy:public.exam_subjects.tenant_isolation
policy:public.exam_subjects.platform_read
policy:public.exam_marks.tenant_isolation
policy:public.exam_marks.platform_read
policy:public.exam_results.tenant_isolation
policy:public.exam_results.platform_read
policy:public.result_corrections.tenant_isolation
policy:public.result_corrections.platform_read
policy:public.notices.tenant_isolation
policy:public.notices.platform_read
policy:public.notice_audience.tenant_isolation
policy:public.notice_audience.platform_read
policy:public.notice_reads.tenant_isolation
policy:public.notice_reads.platform_read
# RLS policies — special §2.3 sets (P1-07)
policy:public.schools.tenant_isolation
policy:public.schools.tenant_insert
policy:public.schools.tenant_update
policy:public.school_memberships.tenant_isolation
policy:public.school_memberships.platform_read
policy:public.school_memberships.platform_write
policy:public.audit_logs.audit_logs_select
policy:public.audit_logs.audit_logs_insert
# views (P10-01)
view:public.invoice_balances
view:public.payment_unallocated
<!-- schema-drift:allowlist:end -->
