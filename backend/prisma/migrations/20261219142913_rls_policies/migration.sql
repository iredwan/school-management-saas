-- ---------------------------------------------------------------------------
-- P1-07 — Row-Level Security for every tenant table created so far
-- (05_Schema.md §2.1–§2.3). No Prisma schema change: RLS, policies and the
-- helper function are hand-written SQL. Applied to 05_Schema §2.2 exactly:
--   ENABLE + FORCE (the owner is subject too) + tenant_isolation (ALL) +
--   platform_read (SELECT, Super Admin support mode is READ-ONLY).
-- ---------------------------------------------------------------------------

-- Reusable helper for migration authors: applies the §2.2 standard policy set
-- to a tenant table by name (any later migration: SELECT app.apply_tenant_isolation('public.<table>')).
-- Migration-only tooling: EXECUTE is revoked from PUBLIC and from sms_app
-- below (it is DDL; sms_app is not the owner, so it could never run it).
CREATE OR REPLACE FUNCTION app.apply_tenant_isolation(p_table regclass) RETURNS void LANGUAGE plpgsql
AS $$
BEGIN
  EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', p_table);
  EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', p_table);
  EXECUTE format(
    'CREATE POLICY tenant_isolation ON %s
       USING (school_id = app.current_school_id())
       WITH CHECK (school_id = app.current_school_id())',
    p_table);
  EXECUTE format(
    'CREATE POLICY platform_read ON %s FOR SELECT USING (app.platform_mode())',
    p_table);
END
$$;

REVOKE ALL ON FUNCTION app.apply_tenant_isolation(regclass) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.apply_tenant_isolation(regclass) FROM sms_app;

-- Standard tenant tables (§2.2).
SELECT app.apply_tenant_isolation('public.school_settings');
SELECT app.apply_tenant_isolation('public.user_invitations');
SELECT app.apply_tenant_isolation('public.number_sequences');
SELECT app.apply_tenant_isolation('public.idempotency_keys');
SELECT app.apply_tenant_isolation('public.report_exports');

-- ---------------------------------------------------------------------------
-- Special policies (05_Schema.md §2.3)
-- ---------------------------------------------------------------------------

-- schools: visible when it is the active school, the user has an active
-- membership in it (school switcher), or platform support mode is on.
-- INSERT only for sign-up (the row must be created by the acting user);
-- UPDATE by the active school or platform support mode; no DELETE policy
-- (schools are archived/suspended, never hard-deleted).
ALTER TABLE "schools" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "schools" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "schools" FOR SELECT
  USING (
    id = app.current_school_id()
    OR id IN (
      SELECT sm.school_id FROM public.school_memberships sm
      WHERE sm.user_id = app.current_user_id() AND sm.status = 'active'
    )
    OR app.platform_mode()
  );
CREATE POLICY tenant_insert ON "schools" FOR INSERT
  WITH CHECK (created_by = app.current_user_id());
CREATE POLICY tenant_update ON "schools" FOR UPDATE
  USING (id = app.current_school_id() OR app.platform_mode())
  WITH CHECK (id = app.current_school_id() OR app.platform_mode());

-- school_memberships: a user may list their own memberships before choosing a
-- school (context {userId} only); writes stay inside the active school.
-- platform_read/platform_write cover Super Admin suspension.
ALTER TABLE "school_memberships" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "school_memberships" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "school_memberships"
  USING (school_id = app.current_school_id() OR user_id = app.current_user_id())
  WITH CHECK (school_id = app.current_school_id());
CREATE POLICY platform_read ON "school_memberships" FOR SELECT
  USING (app.platform_mode());
CREATE POLICY platform_write ON "school_memberships"
  USING (app.platform_mode()) WITH CHECK (app.platform_mode());

-- audit_logs: append-only trail. Tenant rows are visible in their school,
-- platform-level rows (school_id NULL) only in platform support mode. No
-- UPDATE/DELETE policies: those are denied outright, in addition to the
-- REVOKE + deny_mutation trigger from P1-06.
-- INSERT: platform-level events (school_id NULL, any context), the active
-- school, or platform support mode — a row naming another school is rejected
-- (05_Schema §2.1 fail-closed; the service sets the fields).
ALTER TABLE "audit_logs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "audit_logs" FORCE ROW LEVEL SECURITY;
CREATE POLICY audit_logs_select ON "audit_logs" FOR SELECT
  USING (
    school_id = app.current_school_id()
    OR (school_id IS NULL AND app.platform_mode())
    OR app.platform_mode()
  );
CREATE POLICY audit_logs_insert ON "audit_logs" FOR INSERT
  WITH CHECK (
    school_id IS NULL
    OR school_id = app.current_school_id()
    OR app.platform_mode()
  );
