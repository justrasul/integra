-- migrate:up
-- Failed access-code guesses changed tema.access_codes.failed_attempts without an audit entry until
-- the lock-out threshold was reached (review finding audit-failed-attempts-unaudited; product
-- invariant "every state-changing action writes to the audit log in the same transaction").
--
-- tema.check_access_code is replaced (forward-only: 20261212120000_access.sql is already applied).
-- The only change is the ELSE branch: every counted failure now appends access_code.attempt_failed
-- (system actor, subject = the code's id, before/after = the counter) on the code's company chain.
-- Nothing about the guess itself is recorded: no code, no hint, no address.
--
-- Volume is bounded by the lock-out itself: a live code collects at most threshold - 1 of these
-- entries, then access_code.locked, and nothing while it is locked. Guesses whose hint matches no
-- live code change no row and write nothing; they are limited per client address by the
-- application's rate limit.
--
-- Entry body version 1, as tema.access_audit writes it. Additive: no audit row is changed.
-- Down path: restore from backup (forward-only); the down section fails on purpose.

CREATE OR REPLACE FUNCTION tema.check_access_code(p_code_hash text, p_code_hint text, p_max_failed_attempts integer,
                                                  p_lock_seconds integer, p_request_id text DEFAULT NULL)
RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, tema, audit AS $$
DECLARE
  c tema.access_codes;
BEGIN
  PERFORM tema.assert_redemption_args(p_code_hash, p_request_id);
  IF p_code_hint IS NULL OR p_code_hint !~ '^[0-9A-Z]{2,8}$' THEN
    RAISE EXCEPTION 'code hint has an invalid format' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF p_max_failed_attempts IS NULL OR p_max_failed_attempts NOT BETWEEN 1 AND 1000
     OR p_lock_seconds IS NULL OR p_lock_seconds NOT BETWEEN 1 AND 2592000 THEN
    RAISE EXCEPTION 'lock-out threshold or duration out of range' USING ERRCODE = 'invalid_parameter_value';
  END IF;

  IF tema.access_code_hint_locked(p_code_hint) THEN
    RETURN 'locked';
  END IF;

  SELECT * INTO c FROM tema.access_codes a WHERE a.code_hash = p_code_hash;
  IF FOUND THEN
    RETURN tema.access_code_status(c);
  END IF;

  FOR c IN
    SELECT * FROM tema.access_codes a
     WHERE a.code_hint = p_code_hint AND a.revoked_at IS NULL AND a.expires_at > now()
       AND a.use_count < a.max_uses AND (a.locked_until IS NULL OR a.locked_until <= now())
     ORDER BY a.id
       FOR UPDATE
  LOOP
    IF c.failed_attempts + 1 >= p_max_failed_attempts THEN
      UPDATE tema.access_codes a
         SET failed_attempts = 0, locked_until = now() + make_interval(secs => p_lock_seconds)
       WHERE a.id = c.id;
      PERFORM tema.access_audit(c.company_id, 'access_code.locked', NULL, 'system', 'access_code', c.id::text,
        NULL, jsonb_build_object('failed_attempts', c.failed_attempts + 1, 'lock_seconds', p_lock_seconds),
        p_request_id);
    ELSE
      UPDATE tema.access_codes a SET failed_attempts = a.failed_attempts + 1 WHERE a.id = c.id;
      PERFORM tema.access_audit(c.company_id, 'access_code.attempt_failed', NULL, 'system', 'access_code',
        c.id::text, jsonb_build_object('failed_attempts', c.failed_attempts),
        jsonb_build_object('failed_attempts', c.failed_attempts + 1), p_request_id);
    END IF;
  END LOOP;
  RETURN 'invalid';
END $$;
REVOKE ALL ON FUNCTION tema.check_access_code(text, text, integer, integer, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tema.check_access_code(text, text, integer, integer, text) TO tema_app;

-- migrate:down
DO $$ BEGIN RAISE EXCEPTION 'forward-only migration: restore from backup (docs/OPERATIONS.md)'; END $$;
