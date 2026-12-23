-- P2-13 — app.purge_expired() housekeeping (05_Schema §5, §8) and the
-- expired-idempotency-key delete policy.
--
-- Retention: sessions / OTPs / password-reset tokens / OAuth flow states are
-- purged 7 days after expiry; idempotency keys are purged once expired (24 h
-- TTL). Global auth tables have no RLS; idempotency_keys is a tenant table
-- with forced RLS, so cross-tenant housekeeping is allowed to delete ONLY
-- already-expired rows through the dedicated policy below — data stays
-- readable only inside its tenant (tenant_isolation / platform_read unchanged).

CREATE OR REPLACE FUNCTION app.purge_expired() RETURNS bigint LANGUAGE plpgsql VOLATILE
AS $$
DECLARE
  v_total bigint := 0;
  v_count bigint;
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

  DELETE FROM public.idempotency_keys
   WHERE expires_at < now();
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_total := v_total + v_count;

  RETURN v_total;
END
$$;

REVOKE ALL ON FUNCTION app.purge_expired() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.purge_expired() TO sms_app;

-- Housekeeping delete policy for expired idempotency keys only.
CREATE POLICY purge_expired ON public.idempotency_keys FOR DELETE
  USING (expires_at < now());
