-- P14-01: Super Admin support mode (AppFlow §5.12; 05_Schema §2.2 `platform_read`).
-- One nullable column on the global auth_sessions table: the school a Super
-- Admin is viewing read-only in this session (NULL = no support mode). The id
-- is written only by POST /platform/schools/:id/support and is never accepted
-- from request input (S-03). ON DELETE SET NULL mirrors active_school_id.
ALTER TABLE "auth_sessions" ADD COLUMN "support_school_id" uuid;
ALTER TABLE "auth_sessions"
  ADD CONSTRAINT "auth_sessions_support_school_id_fkey"
  FOREIGN KEY ("support_school_id") REFERENCES "schools"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
