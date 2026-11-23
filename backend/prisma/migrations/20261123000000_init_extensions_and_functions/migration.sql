-- Extensions required by exclusion constraints and fuzzy/substring search
-- indexes (05_Schema.md §1). Both are trusted extensions (PostgreSQL 18 docs:
-- installable by a non-superuser with CREATE privilege on the database).
CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Schema for backend-defined SQL functions (05_Schema.md §1).
CREATE SCHEMA IF NOT EXISTS app;

-- Reads the tenant id set per transaction by the backend; unset/empty context
-- yields NULL so RLS policies match no rows (fail-closed).
CREATE OR REPLACE FUNCTION app.current_school_id() RETURNS uuid LANGUAGE sql STABLE
  AS $$ SELECT NULLIF(current_setting('app.current_school_id', true), '')::uuid $$;

-- Reads the acting user id set per transaction by the backend (audit columns).
CREATE OR REPLACE FUNCTION app.current_user_id() RETURNS uuid LANGUAGE sql STABLE
  AS $$ SELECT NULLIF(current_setting('app.current_user_id', true), '')::uuid $$;

-- Platform Super Admin bypass flag, read by policies and guards ('on'/'off').
CREATE OR REPLACE FUNCTION app.platform_mode() RETURNS boolean LANGUAGE sql STABLE
  AS $$ SELECT COALESCE(current_setting('app.platform_mode', true), 'off') = 'on' $$;

-- Generic updated_at maintainer; bound as BEFORE UPDATE trigger by the
-- migrations that create tables with an updated_at column (P1-03+).
CREATE OR REPLACE FUNCTION app.set_updated_at() RETURNS trigger LANGUAGE plpgsql
  AS $$ BEGIN NEW.updated_at = now(); RETURN NEW; END $$;

-- Blocks UPDATE/DELETE; bound to audit_logs by its table migration (P1-06)
-- so the audit trail stays append-only even for the owner role.
CREATE OR REPLACE FUNCTION app.deny_mutation() RETURNS trigger LANGUAGE plpgsql
  AS $$ BEGIN RAISE EXCEPTION 'audit_logs are append-only (mutation denied)'; END $$;

-- The app schema must be usable by the runtime role for function calls.
GRANT USAGE ON SCHEMA app TO sms_app;
