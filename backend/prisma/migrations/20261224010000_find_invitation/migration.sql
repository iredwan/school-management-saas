-- ---------------------------------------------------------------------------
-- P5-04 — Invitation token lookup before tenant context (05_Schema §2.3/§5).
-- `app.find_invitation(token_hash bytea)` is a SECURITY DEFINER function
-- owned by the migration role: a visitor accepting an invitation has no
-- tenant context yet, so the pending invitation row must be readable without
-- one. Like app.purge_expired() (P2-13), it toggles `app.platform_mode`
-- transaction-locally for the duration of the lookup (the existing
-- `platform_read` policies supply SELECT visibility) and restores the
-- previous value, so the caller's transaction never keeps platform mode on.
-- Only a pending row (accepted_at IS NULL AND revoked_at IS NULL) is
-- returned; the caller verifies expiry and the email match.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION app.find_invitation(p_token_hash bytea)
RETURNS TABLE (
  id uuid,
  school_id uuid,
  email text,
  role public.role_key,
  invited_by uuid,
  expires_at timestamptz,
  accepted_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz,
  school_name text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, app
AS $$
DECLARE
  v_previous text;
BEGIN
  v_previous := COALESCE(current_setting('app.platform_mode', true), 'off');
  PERFORM set_config('app.platform_mode', 'on', true);

  RETURN QUERY
    SELECT i.id, i.school_id, i.email, i.role, i.invited_by, i.expires_at,
           i.accepted_at, i.revoked_at, i.created_at, s.name
    FROM public.user_invitations i
    JOIN public.schools s ON s.id = i.school_id
    WHERE i.token_hash = p_token_hash
      AND i.accepted_at IS NULL
      AND i.revoked_at IS NULL
    LIMIT 1;

  PERFORM set_config('app.platform_mode', v_previous, true);
END
$$;

REVOKE ALL ON FUNCTION app.find_invitation(bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.find_invitation(bytea) TO sms_app;
