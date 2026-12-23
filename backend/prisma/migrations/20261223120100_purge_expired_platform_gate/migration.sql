-- P2-13 follow-up — expired idempotency keys still need SELECT visibility to be
-- deleted: PostgreSQL applies SELECT policies to the rows targeted by DELETE,
-- and the fail-closed SELECT policies only see rows in the active tenant or
-- in platform mode. The purge therefore toggles platform_mode transaction-
-- locally (platform_read already grants SELECT) and the DELETE policy requires
-- it, so only the housekeeping path can remove expired keys — and only keys
-- whose expires_at has already passed.

CREATE OR REPLACE FUNCTION app.purge_expired() RETURNS bigint LANGUAGE plpgsql VOLATILE
AS $$
DECLARE
  v_total bigint := 0;
  v_count bigint;
  v_prev_platform text;
BEGIN
  DELETE FROM public.auth_sessions
   WHERE absolute_expires_at < now() - interval '7 days'
      OR (revoked_at IS NOT NULL AND revoked_at < now() - interval '7 days');
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_total := v_total + v_count;

  DELETE FROM public.email_verification_otps
   WHERE expires_at < now() - interval '7 days';
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_total := v_total + v_count;

  DELETE FROM public.password_reset_tokens
   WHERE expires_at < now() - interval '7 days';
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_total := v_total + v_count;

  DELETE FROM public.oauth_flow_states
   WHERE expires_at < now() - interval '7 days';
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_total := v_total + v_count;

  v_prev_platform := COALESCE(current_setting('app.platform_mode', true), 'off');
  PERFORM set_config('app.platform_mode', 'on', true);
  DELETE FROM public.idempotency_keys
   WHERE expires_at < now();
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_total := v_total + v_count;
  PERFORM set_config('app.platform_mode', v_prev_platform, true);

  RETURN v_total;
END
$$;

DROP POLICY purge_expired ON public.idempotency_keys;
CREATE POLICY purge_expired ON public.idempotency_keys FOR DELETE
  USING (app.platform_mode() AND expires_at < now());
