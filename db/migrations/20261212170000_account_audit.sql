-- migrate:up
-- Account events that changed state without an entry in the same transaction (review findings
-- audit-session-events-not-atomic and audit-2fa-backup-codes-passkey-rename-unaudited; ADR 0007 §2
-- amendment of 2026-12-12). Same pattern as the triggers of 20261212120000_access.sql: the entry is
-- appended by an AFTER trigger, so the change and its entry commit together or not at all.
--
-- 1. auth.session_ended: every deleted session row (sign-out, revocation, expiry clean-up, cascade
--    from a deleted account). The authentication library deletes sessions with single autocommit
--    statements and its hooks run after the commit; the trigger is the only place that cannot be
--    skipped. The library's request path is not visible here, so the entry carries the session id and
--    whether the session had already expired; the authentication plugin still adds auth.signed_out
--    with the reason and request id on a best-effort basis (src/modules/access/auth-audit.ts).
-- 2. auth.backup_codes_changed: the backup-code set of an active second factor was replaced
--    (regenerated) or shortened (a code was used). Codes are never copied into the entry.
-- 3. auth.passkey_renamed: a passkey's name changed. Only the passkey id is recorded.
--
-- Entry body version 1, as tema.access_audit writes it. Additive: no audit row is changed.
-- Down path: restore from backup (forward-only); the down section fails on purpose.

CREATE FUNCTION tema.audit_session_end() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, tema, audit AS $$
DECLARE
  v_actor    uuid;
  v_role     text;
  v_expired  boolean := OLD.expires_at <= now();
BEGIN
  IF v_expired THEN
    -- Nobody acted: an expired session was cleaned up.
    v_role := 'system';
  ELSE
    SELECT actor_id, actor_role INTO v_actor, v_role FROM tema.account_event_actor(OLD.user_id);
  END IF;
  PERFORM tema.access_audit(
    tema.holding_id(), 'auth.session_ended',
    v_actor, v_role, 'user', OLD.user_id::text,
    NULL,
    jsonb_build_object('session_id', OLD.id::text, 'expired', v_expired),
    NULL);
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION tema.audit_session_end() FROM PUBLIC;
CREATE TRIGGER auth_sessions_audit_end AFTER DELETE ON tema.auth_sessions
  FOR EACH ROW EXECUTE FUNCTION tema.audit_session_end();

CREATE FUNCTION tema.audit_backup_codes_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, tema, audit AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM tema.account_event_actor(NEW.user_id);
  PERFORM tema.access_audit(
    tema.holding_id(), 'auth.backup_codes_changed',
    a.actor_id, a.actor_role, 'user', NEW.user_id::text,
    NULL, jsonb_build_object('two_factor_id', NEW.id::text), NULL);
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION tema.audit_backup_codes_change() FROM PUBLIC;
-- Only for an active second factor: setting one up rewrites the unverified row, and turning it on
-- is logged as auth.two_factor_enabled.
CREATE TRIGGER auth_two_factors_audit_backup_codes AFTER UPDATE OF backup_codes ON tema.auth_two_factors
  FOR EACH ROW WHEN (OLD.verified IS TRUE AND OLD.backup_codes IS DISTINCT FROM NEW.backup_codes)
  EXECUTE FUNCTION tema.audit_backup_codes_change();

CREATE FUNCTION tema.audit_passkey_rename() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, tema, audit AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM tema.account_event_actor(NEW.user_id);
  PERFORM tema.access_audit(
    tema.holding_id(), 'auth.passkey_renamed',
    a.actor_id, a.actor_role, 'user', NEW.user_id::text,
    NULL, jsonb_build_object('passkey_id', NEW.id::text), NULL);
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION tema.audit_passkey_rename() FROM PUBLIC;
CREATE TRIGGER auth_passkeys_audit_rename AFTER UPDATE OF name ON tema.auth_passkeys
  FOR EACH ROW WHEN (OLD.name IS DISTINCT FROM NEW.name)
  EXECUTE FUNCTION tema.audit_passkey_rename();

-- migrate:down
DO $$ BEGIN RAISE EXCEPTION 'forward-only migration: restore from backup (docs/OPERATIONS.md)'; END $$;
