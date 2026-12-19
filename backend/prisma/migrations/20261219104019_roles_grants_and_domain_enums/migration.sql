-- CreateEnum
CREATE TYPE "enrollment_status" AS ENUM ('active', 'promoted', 'completed', 'withdrawn', 'repeated');

-- CreateEnum
CREATE TYPE "admission_status" AS ENUM ('draft', 'submitted', 'under_review', 'approved', 'rejected');

-- CreateEnum
CREATE TYPE "promotion_outcome" AS ENUM ('promoted', 'repeated', 'skipped', 'error');

-- ---------------------------------------------------------------------------
-- Runtime role privileges (05_Schema.md 1, TRD S-18).
-- Roles are cluster-level and created outside migrations: init/00-roles.sh
-- locally (sms_owner + sms_app, P0-06/WF-10/WF-22) and the provisioning /
-- release step in other environments. This migration only grants privileges
-- to the existing sms_app role; it never creates roles or sets passwords.
-- REVOKEs for append-only / never-hard-deleted tables live in the migrations
-- that create those tables (audit_logs P1-06, finance P10-01, exams P11-01).
-- ---------------------------------------------------------------------------

-- Only sms_app may use the app schema (no PUBLIC access to app.* functions).
REVOKE ALL ON SCHEMA app FROM PUBLIC;

GRANT USAGE ON SCHEMA public, app TO sms_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO sms_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO sms_app;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app TO sms_app;

-- Future objects created by sms_owner (migrations) inherit the same runtime
-- privileges, so later tables/functions do not need per-table GRANTs.
ALTER DEFAULT PRIVILEGES FOR ROLE sms_owner IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO sms_app;
ALTER DEFAULT PRIVILEGES FOR ROLE sms_owner IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO sms_app;
ALTER DEFAULT PRIVILEGES FOR ROLE sms_owner IN SCHEMA app
  GRANT EXECUTE ON FUNCTIONS TO sms_app;
