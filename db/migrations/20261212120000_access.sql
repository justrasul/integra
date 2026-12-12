-- migrate:up
-- Access module (ADR 0006 permissions and authentication, ADR 0010 access codes).
--
-- 1. Internal helpers: RFC 8785 canonical JSON for the bodies the database writes itself, and one
--    function that appends such a body to the audit log.
-- 2. Role-scoped helpers. The foundation helpers answer "is the actor in this company at all" and
--    "does the actor hold this role anywhere"; a person who is an author in one company and protocol
--    office in another could combine the two. The helpers here tie a role to the companies its
--    membership covers, and count a staff role only while the person has a second factor (staff
--    must use one, ADR 0006). tema.user_visible is narrowed so that authors see only themselves.
-- 3. Guards on users: the authentication role creates powerless accounts and may change only
--    sign-in fields, and may not switch off the second factor of a person who holds a staff role;
--    nobody raises their own kind, status or level; a sponsor is set only by the redemption of an
--    access code.
-- 4. Account-security events (second factor on and off, passkeys, password changes) are logged by
--    triggers, so the entry commits or rolls back with the change itself.
-- 5. tema.auth_rate_limits: a fixed-window counter shared by all processes (authentication
--    endpoints and access-code redemption). Keys are HMACs, never raw addresses.
-- 6. Access codes: terms are immutable, revocation is final, counters change only through the
--    functions below; policies tie issue, list and revoke to the role's own companies, and a
--    curator to the codes they issued.
-- 7. Redemption without an actor: tema.check_access_code (status, failed attempts, lock-out) and
--    tema.consume_access_code (one transaction: use count, redemption, author membership,
--    consents, sponsor, audit entries).
-- 8. Memberships and redemptions: read by the person or by staff of the company; granted and ended
--    by the protocol office of the company, never to oneself, never above one's own level.
--
-- Nothing here rewrites audit rows. Down path: restore from backup (forward-only migrations).

-- ---------------------------------------------------------------------------------------------
-- 1. Canonical JSON and audit entries written by the database
-- ---------------------------------------------------------------------------------------------

-- RFC 8785 for the narrow domain the database writes: objects with snake_case keys, arrays,
-- printable ASCII strings, safe integers, booleans and null. Anything else is refused rather than
-- serialised differently from src/modules/audit/canonical.ts (tests/access-canonical.test.ts runs
-- both over the same values, and the independent verifier re-checks every stored body).
--   - Keys: snake_case ASCII, so byte order (COLLATE "C") equals RFC 8785's UTF-16 code-unit order.
--   - Strings: printable ASCII (U+0020..U+007E); to_json escapes only " and \ there, as JSON.stringify does.
--   - Numbers: integers within ±(2^53 - 1) in plain decimal form, which is what ECMAScript prints.
CREATE FUNCTION tema.canonical_json(p_value jsonb) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog AS $$
DECLARE
  v_type text := jsonb_typeof(p_value);
  v_text text;
BEGIN
  IF p_value IS NULL OR v_type = 'null' THEN
    RETURN 'null';
  ELSIF v_type = 'boolean' THEN
    RETURN p_value #>> '{}';
  ELSIF v_type = 'number' THEN
    v_text := p_value #>> '{}';
    IF v_text !~ '^(0|-?[1-9][0-9]{0,15})$' OR abs(v_text::numeric) > 9007199254740991 THEN
      RAISE EXCEPTION 'canonical_json supports safe integers only' USING ERRCODE = 'invalid_parameter_value';
    END IF;
    RETURN v_text;
  ELSIF v_type = 'string' THEN
    v_text := p_value #>> '{}';
    IF v_text !~ '^[ -~]*$' THEN
      RAISE EXCEPTION 'canonical_json supports printable ASCII strings only' USING ERRCODE = 'invalid_parameter_value';
    END IF;
    RETURN to_json(v_text)::text;
  ELSIF v_type = 'array' THEN
    RETURN '[' || coalesce((SELECT string_agg(tema.canonical_json(e.value), ',' ORDER BY e.n)
                              FROM jsonb_array_elements(p_value) WITH ORDINALITY AS e(value, n)), '') || ']';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(p_value) AS k(key) WHERE k.key !~ '^[a-z][a-z0-9_]{0,62}$') THEN
    RAISE EXCEPTION 'canonical_json supports snake_case keys only' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  RETURN '{' || coalesce((SELECT string_agg(to_json(k.key)::text || ':' || tema.canonical_json(p_value -> k.key), ','
                                            ORDER BY k.key COLLATE "C")
                            FROM jsonb_object_keys(p_value) AS k(key)), '') || '}';
END $$;
REVOKE ALL ON FUNCTION tema.canonical_json(jsonb) FROM PUBLIC;

-- Appends one decisions-lane entry with the same ten keys the audit module writes (entry version 1).
-- Internal: called only by the SECURITY DEFINER functions and triggers of this migration.
CREATE FUNCTION tema.access_audit(p_company_id uuid, p_action text, p_actor_id uuid, p_actor_role text,
                                  p_subject_type text, p_subject_id text, p_before jsonb, p_after jsonb,
                                  p_request_id text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, tema, audit AS $$
BEGIN
  IF p_company_id IS NULL THEN
    RAISE EXCEPTION 'no company chain for audit action %', p_action USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  PERFORM 1 FROM audit.append(tema.canonical_json(jsonb_build_object(
    'v', 1,
    'company_id', p_company_id::text,
    'action', p_action,
    'actor_id', p_actor_id::text,
    'actor_role', p_actor_role,
    'subject_type', p_subject_type,
    'subject_id', p_subject_id,
    'before', p_before,
    'after', p_after,
    'request_id', p_request_id)));
END $$;
REVOKE ALL ON FUNCTION tema.access_audit(uuid, text, uuid, text, text, text, jsonb, jsonb, text) FROM PUBLIC;

-- ---------------------------------------------------------------------------------------------
-- 2. Role-scoped helpers
-- ---------------------------------------------------------------------------------------------

-- Companies (with their descendants) covered by the user's active memberships in any of the roles.
-- With p_require_second_factor, a staff role counts only while the user has a second factor.
-- Internal: policies use the actor-bound wrappers below.
CREATE FUNCTION tema.user_role_company_ids(p_user_id uuid, p_roles text[], p_require_second_factor boolean)
RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, tema AS $$
  WITH RECURSIVE scope(id) AS (
    SELECT m.company_id
      FROM tema.memberships m
      JOIN tema.users u ON u.id = m.user_id AND u.status = 'active'
     WHERE m.user_id = p_user_id
       AND m.role_code = ANY (p_roles)
       AND (NOT p_require_second_factor OR m.role_code = 'author' OR u.two_factor_enabled)
       AND m.valid_from <= now() AND (m.valid_to IS NULL OR m.valid_to > now())
    UNION
    SELECT c.id FROM tema.companies c JOIN scope s ON c.parent_id = s.id
  )
  SELECT coalesce(array_agg(DISTINCT id), '{}'::uuid[]) FROM scope
$$;
REVOKE ALL ON FUNCTION tema.user_role_company_ids(uuid, text[], boolean) FROM PUBLIC;

-- Companies where the actor holds one of the roles (staff roles only with a second factor).
CREATE FUNCTION tema.actor_role_company_ids(p_roles text[]) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, tema AS $$
  SELECT tema.user_role_company_ids(tema.actor_id(), p_roles, true)
$$;
REVOKE ALL ON FUNCTION tema.actor_role_company_ids(text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tema.actor_role_company_ids(text[]) TO tema_app;

-- Highest confidentiality level the actor holds through the roles in a company (memberships of the
-- company and of its ancestors); 0 if none.
CREATE FUNCTION tema.actor_role_max_level(p_company_id uuid, p_roles text[]) RETURNS smallint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, tema AS $$
  WITH RECURSIVE ancestors(id, depth) AS (
    SELECT p_company_id, 0 WHERE p_company_id IS NOT NULL
    UNION ALL
    SELECT c.parent_id, a.depth + 1
      FROM tema.companies c JOIN ancestors a ON c.id = a.id
     WHERE c.parent_id IS NOT NULL AND a.depth < 64
  )
  SELECT coalesce(max(m.max_confidentiality), 0)::smallint
    FROM tema.memberships m
    JOIN tema.users u ON u.id = m.user_id AND u.status = 'active'
   WHERE m.user_id = tema.actor_id()
     AND m.role_code = ANY (p_roles)
     AND (m.role_code = 'author' OR u.two_factor_enabled)
     AND m.company_id IN (SELECT id FROM ancestors)
     AND m.valid_from <= now() AND (m.valid_to IS NULL OR m.valid_to > now())
$$;
REVOKE ALL ON FUNCTION tema.actor_role_max_level(uuid, text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tema.actor_role_max_level(uuid, text[]) TO tema_app;

-- True if the user has a membership (any role, current or past) in a company where the actor holds
-- one of the roles.
CREATE FUNCTION tema.user_in_actor_role_scope(p_user_id uuid, p_roles text[]) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, tema AS $$
  SELECT EXISTS (
    SELECT 1 FROM tema.memberships m
     WHERE m.user_id = p_user_id
       AND m.company_id = ANY (tema.actor_role_company_ids(p_roles))
  )
$$;
REVOKE ALL ON FUNCTION tema.user_in_actor_role_scope(uuid, text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tema.user_in_actor_role_scope(uuid, text[]) TO tema_app;

-- True while the user holds an active staff role (any role but author) anywhere. Staff must keep a
-- second factor (ADR 0006): the authentication role may not switch it off for them (users_guard),
-- and the authentication plugin asks first so that the person gets a clean refusal.
CREATE FUNCTION tema.user_holds_staff_role(p_user_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, tema AS $$
  SELECT EXISTS (
    SELECT 1 FROM tema.memberships m
     WHERE m.user_id = p_user_id AND m.role_code <> 'author'
       AND m.valid_from <= now() AND (m.valid_to IS NULL OR m.valid_to > now())
  )
$$;
REVOKE ALL ON FUNCTION tema.user_holds_staff_role(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tema.user_holds_staff_role(uuid) TO tema_auth;

-- Narrowed: the actor, or a person with a membership in a company where the actor holds a staff
-- role. Authors no longer see the other people of their company. (Grants are kept by REPLACE.)
CREATE OR REPLACE FUNCTION tema.user_visible(p_user_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, tema AS $$
  SELECT p_user_id = tema.actor_id()
      OR tema.user_in_actor_role_scope(
           p_user_id, ARRAY(SELECT r.code FROM tema.roles r WHERE r.code <> 'author'))
$$;

-- ---------------------------------------------------------------------------------------------
-- 3. Guards on users
-- ---------------------------------------------------------------------------------------------

CREATE FUNCTION tema.users_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, tema AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF current_user = 'tema_auth'
       AND (NEW.kind <> 'external' OR NEW.status <> 'active' OR NEW.level <> 'newcomer'
            OR NEW.sponsor_id IS NOT NULL OR NEW.sso_subject IS NOT NULL OR NEW.two_factor_enabled) THEN
      RAISE EXCEPTION 'a new account starts as an external newcomer without sponsor or second factor'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.id <> OLD.id OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'a user''s id and creation time never change' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF current_user = 'tema_auth' THEN
    IF NEW.kind IS DISTINCT FROM OLD.kind OR NEW.status IS DISTINCT FROM OLD.status
       OR NEW.level IS DISTINCT FROM OLD.level OR NEW.sponsor_id IS DISTINCT FROM OLD.sponsor_id
       OR NEW.sso_subject IS DISTINCT FROM OLD.sso_subject OR NEW.locale IS DISTINCT FROM OLD.locale
       OR NEW.time_zone IS DISTINCT FROM OLD.time_zone THEN
      RAISE EXCEPTION 'the authentication role changes sign-in fields only' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF OLD.two_factor_enabled AND NOT NEW.two_factor_enabled AND tema.user_holds_staff_role(NEW.id) THEN
      RAISE EXCEPTION 'staff keep their second factor' USING ERRCODE = 'insufficient_privilege';
    END IF;
  ELSIF current_user = 'tema_app' THEN
    IF NEW.sponsor_id IS DISTINCT FROM OLD.sponsor_id THEN
      RAISE EXCEPTION 'a sponsor is set only by redeeming an access code' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF NEW.id = tema.actor_id()
       AND (NEW.kind IS DISTINCT FROM OLD.kind OR NEW.status IS DISTINCT FROM OLD.status
            OR NEW.level IS DISTINCT FROM OLD.level) THEN
      RAISE EXCEPTION 'nobody changes their own kind, status or level' USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION tema.users_guard() FROM PUBLIC;
CREATE TRIGGER users_guard BEFORE INSERT OR UPDATE ON tema.users
  FOR EACH ROW EXECUTE FUNCTION tema.users_guard();

-- Staff may update people of the companies where they are protocol office; everyone may update
-- their own row (the guard above limits what changes).
ALTER POLICY users_app_update ON tema.users
  USING (id = (SELECT tema.actor_id()) OR tema.user_in_actor_role_scope(id, ARRAY['protocol_office']))
  WITH CHECK (id = (SELECT tema.actor_id()) OR tema.user_in_actor_role_scope(id, ARRAY['protocol_office']));

-- ---------------------------------------------------------------------------------------------
-- 4. Account-security events, logged on the holding's chain in the changing transaction
-- ---------------------------------------------------------------------------------------------

-- Who acted: through the authentication role, the person themself; otherwise the transaction's
-- actor, or the system (seed and maintenance run without an actor).
CREATE FUNCTION tema.account_event_actor(p_user_id uuid, OUT actor_id uuid, OUT actor_role text)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, tema AS $$
BEGIN
  IF session_user = 'tema_auth' THEN
    actor_id := p_user_id;
    actor_role := NULL;
  ELSE
    actor_id := tema.actor_id();
    actor_role := CASE WHEN actor_id IS NULL THEN 'system' END;
  END IF;
END $$;
REVOKE ALL ON FUNCTION tema.account_event_actor(uuid) FROM PUBLIC;

CREATE FUNCTION tema.audit_two_factor_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, tema, audit AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM tema.account_event_actor(NEW.id);
  PERFORM tema.access_audit(
    tema.holding_id(),
    CASE WHEN NEW.two_factor_enabled THEN 'auth.two_factor_enabled' ELSE 'auth.two_factor_disabled' END,
    a.actor_id, a.actor_role, 'user', NEW.id::text,
    jsonb_build_object('two_factor_enabled', OLD.two_factor_enabled),
    jsonb_build_object('two_factor_enabled', NEW.two_factor_enabled),
    NULL);
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION tema.audit_two_factor_change() FROM PUBLIC;
CREATE TRIGGER users_audit_two_factor AFTER UPDATE OF two_factor_enabled ON tema.users
  FOR EACH ROW WHEN (OLD.two_factor_enabled IS DISTINCT FROM NEW.two_factor_enabled)
  EXECUTE FUNCTION tema.audit_two_factor_change();

CREATE FUNCTION tema.audit_passkey_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, tema, audit AS $$
DECLARE
  v_user     uuid;
  v_passkey  uuid;
  a          record;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_user := NEW.user_id;
    v_passkey := NEW.id;
  ELSE
    v_user := OLD.user_id;
    v_passkey := OLD.id;
  END IF;
  SELECT * INTO a FROM tema.account_event_actor(v_user);
  PERFORM tema.access_audit(
    tema.holding_id(),
    CASE WHEN TG_OP = 'INSERT' THEN 'auth.passkey_added' ELSE 'auth.passkey_removed' END,
    a.actor_id, a.actor_role, 'user', v_user::text,
    NULL, jsonb_build_object('passkey_id', v_passkey::text), NULL);
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION tema.audit_passkey_change() FROM PUBLIC;
CREATE TRIGGER auth_passkeys_audit AFTER INSERT OR DELETE ON tema.auth_passkeys
  FOR EACH ROW EXECUTE FUNCTION tema.audit_passkey_change();

CREATE FUNCTION tema.audit_password_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, tema, audit AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM tema.account_event_actor(NEW.user_id);
  PERFORM tema.access_audit(
    tema.holding_id(), 'auth.password_changed',
    a.actor_id, a.actor_role, 'user', NEW.user_id::text,
    NULL, jsonb_build_object('account_id', NEW.id::text), NULL);
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION tema.audit_password_change() FROM PUBLIC;
CREATE TRIGGER auth_accounts_audit_password AFTER UPDATE OF password ON tema.auth_accounts
  FOR EACH ROW WHEN (OLD.password IS NOT NULL AND NEW.password IS DISTINCT FROM OLD.password)
  EXECUTE FUNCTION tema.audit_password_change();

-- ---------------------------------------------------------------------------------------------
-- 5. Rate limits (authentication role only)
-- ---------------------------------------------------------------------------------------------

-- Not a business table: no company, no personal data. `key` is HMAC-SHA-256(secret, purpose | client
-- address | path) in hex, so raw addresses are never stored.
CREATE TABLE tema.auth_rate_limits (
  key                text PRIMARY KEY CHECK (key ~ '^[0-9a-f]{64}$'),
  hits               integer NOT NULL CHECK (hits >= 0),
  window_started_at  timestamptz NOT NULL
);
CREATE INDEX auth_rate_limits_window_idx ON tema.auth_rate_limits (window_started_at);
ALTER TABLE tema.auth_rate_limits ENABLE ROW LEVEL SECURITY;
CREATE POLICY auth_rate_limits_auth ON tema.auth_rate_limits FOR ALL TO tema_auth USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON tema.auth_rate_limits TO tema_auth;

-- One request against `p_key` in a fixed window: check and increment in a single statement, so
-- concurrent requests cannot all pass a stale read. The counter stops at p_max + 1.
CREATE FUNCTION tema.consume_rate_limit(p_key text, p_window_seconds integer, p_max integer)
RETURNS TABLE (allowed boolean, retry_after_seconds integer)
LANGUAGE plpgsql SET search_path = pg_catalog, tema AS $$
DECLARE
  v_now    timestamptz := clock_timestamp();
  v_hits   integer;
  v_start  timestamptz;
BEGIN
  IF p_key IS NULL OR p_key !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'rate-limit key must be a hex HMAC' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF p_window_seconds IS NULL OR p_window_seconds NOT BETWEEN 1 AND 86400
     OR p_max IS NULL OR p_max NOT BETWEEN 1 AND 100000 THEN
    RAISE EXCEPTION 'rate-limit window or maximum out of range' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  INSERT INTO tema.auth_rate_limits AS r (key, hits, window_started_at)
  VALUES (p_key, 1, v_now)
  ON CONFLICT (key) DO UPDATE SET
    hits = CASE WHEN r.window_started_at <= v_now - make_interval(secs => p_window_seconds) THEN 1
                ELSE least(r.hits + 1, p_max + 1) END,
    window_started_at = CASE WHEN r.window_started_at <= v_now - make_interval(secs => p_window_seconds) THEN v_now
                             ELSE r.window_started_at END
  RETURNING r.hits, r.window_started_at INTO v_hits, v_start;
  IF v_hits <= p_max THEN
    RETURN QUERY SELECT true, NULL::integer;
  ELSE
    RETURN QUERY SELECT false,
      greatest(1, ceil(extract(epoch FROM (v_start + make_interval(secs => p_window_seconds) - v_now))))::integer;
  END IF;
END $$;
REVOKE ALL ON FUNCTION tema.consume_rate_limit(text, integer, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tema.consume_rate_limit(text, integer, integer) TO tema_auth;

-- ---------------------------------------------------------------------------------------------
-- 6. Access codes
-- ---------------------------------------------------------------------------------------------

ALTER TABLE tema.access_codes
  ADD CONSTRAINT access_codes_locale_tag CHECK (locale IS NULL OR locale ~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$'),
  ADD CONSTRAINT access_codes_hint_format CHECK (code_hint ~ '^[0-9A-Z]{2,8}$');

-- Terms never change; counters only move forward; revocation is final; codes are never deleted.
CREATE FUNCTION tema.access_codes_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, tema AS $$
DECLARE
  mutable constant text[] := ARRAY['use_count', 'failed_attempts', 'locked_until', 'revoked_at', 'revoked_by'];
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'access codes are revoked, not deleted' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF (to_jsonb(NEW) - mutable) IS DISTINCT FROM (to_jsonb(OLD) - mutable) THEN
    RAISE EXCEPTION 'the terms of an access code never change; revoke it and issue a new one'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.revoked_at IS NOT NULL
     AND (NEW.revoked_at IS DISTINCT FROM OLD.revoked_at OR NEW.revoked_by IS DISTINCT FROM OLD.revoked_by) THEN
    RAISE EXCEPTION 'a revoked access code stays revoked' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.use_count < OLD.use_count THEN
    RAISE EXCEPTION 'the use count of an access code never decreases' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION tema.access_codes_guard() FROM PUBLIC;
CREATE TRIGGER access_codes_guard BEFORE UPDATE OR DELETE ON tema.access_codes
  FOR EACH ROW EXECUTE FUNCTION tema.access_codes_guard();

-- Counters belong to the redemption functions; the application may only revoke.
REVOKE UPDATE (use_count, failed_attempts, locked_until) ON tema.access_codes FROM tema_app;
-- Redemptions are written only by tema.consume_access_code.
REVOKE INSERT ON tema.access_code_redemptions FROM tema_app;

ALTER POLICY access_codes_app_read ON tema.access_codes
  USING (company_id = ANY ((SELECT tema.actor_role_company_ids(ARRAY['protocol_office', 'auditor']))::uuid[])
         OR (issued_by = (SELECT tema.actor_id())
             AND company_id = ANY ((SELECT tema.actor_role_company_ids(ARRAY['curator']))::uuid[])));
ALTER POLICY access_codes_app_insert ON tema.access_codes
  WITH CHECK (issued_by = (SELECT tema.actor_id())
              AND company_id = ANY ((SELECT tema.actor_role_company_ids(ARRAY['protocol_office', 'curator']))::uuid[])
              AND max_confidentiality <= tema.actor_role_max_level(company_id, ARRAY['protocol_office', 'curator'])
              AND use_count = 0 AND failed_attempts = 0 AND locked_until IS NULL
              AND revoked_at IS NULL AND revoked_by IS NULL
              AND expires_at > now());
ALTER POLICY access_codes_app_update ON tema.access_codes
  USING (company_id = ANY ((SELECT tema.actor_role_company_ids(ARRAY['protocol_office']))::uuid[])
         OR (issued_by = (SELECT tema.actor_id())
             AND company_id = ANY ((SELECT tema.actor_role_company_ids(ARRAY['curator']))::uuid[])))
  WITH CHECK (revoked_at IS NOT NULL AND revoked_by = (SELECT tema.actor_id()));

-- Status of a code for redemption. A code whose issuer no longer holds an issuing role in its
-- company counts as revoked: the invitation came from a sponsor who can no longer vouch.
CREATE FUNCTION tema.access_code_status(c tema.access_codes) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, tema AS $$
  SELECT CASE
    WHEN c.revoked_at IS NOT NULL THEN 'revoked'
    WHEN c.expires_at <= now() THEN 'expired'
    WHEN c.use_count >= c.max_uses THEN 'exhausted'
    WHEN NOT (c.company_id = ANY (tema.user_role_company_ids(c.issued_by, ARRAY['protocol_office', 'curator'], false)))
      THEN 'revoked'
    WHEN c.locked_until IS NOT NULL AND c.locked_until > now() THEN 'locked'
    ELSE 'valid'
  END
$$;
REVOKE ALL ON FUNCTION tema.access_code_status(tema.access_codes) FROM PUBLIC;

-- True while a live code with this hint is locked. Every guess that ends in the hint is then
-- answered 'locked', the right code included: otherwise a correct guess during the lock-out would
-- still be told apart from a wrong one, and the lock-out would only delay redemption, not stop the
-- guessing. (A different live code that happens to share the hint waits out the lock as well.)
CREATE FUNCTION tema.access_code_hint_locked(p_hint text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, tema AS $$
  SELECT EXISTS (
    SELECT 1 FROM tema.access_codes a
     WHERE a.code_hint = p_hint AND a.locked_until > now()
       AND a.revoked_at IS NULL AND a.expires_at > now() AND a.use_count < a.max_uses
  )
$$;
REVOKE ALL ON FUNCTION tema.access_code_hint_locked(text) FROM PUBLIC;
CREATE INDEX access_codes_hint_idx ON tema.access_codes (code_hint);

-- Shared argument checks of the redemption functions.
CREATE FUNCTION tema.assert_redemption_args(p_code_hash text, p_request_id text) RETURNS void
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, tema AS $$
BEGIN
  IF tema.actor_id() IS NOT NULL THEN
    RAISE EXCEPTION 'access codes are redeemed before sign-in, without an actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_code_hash IS NULL OR p_code_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'code hash must be 64 lower-case hex digits' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF p_request_id IS NOT NULL AND p_request_id !~ '^[A-Za-z0-9._:-]{1,128}$' THEN
    RAISE EXCEPTION 'request id has an invalid format' USING ERRCODE = 'invalid_parameter_value';
  END IF;
END $$;
REVOKE ALL ON FUNCTION tema.assert_redemption_args(text, text) FROM PUBLIC;

-- ---------------------------------------------------------------------------------------------
-- 7. Redemption (called by the application role without an actor)
-- ---------------------------------------------------------------------------------------------

-- Returns the status of a code: valid, invalid, expired, revoked, exhausted or locked. An unknown
-- code counts one failed attempt against each live code with the same hint (the last characters,
-- the part a person might see on a list); a code reaching p_max_failed_attempts is locked for
-- p_lock_seconds and the lock is logged. While a code is locked, every guess with its hint is
-- answered 'locked' and counts nothing. Thresholds are passed by the application (draft values,
-- src/modules/access/settings.ts). Commit the call even when the status is not valid, so that the
-- counters persist.
CREATE FUNCTION tema.check_access_code(p_code_hash text, p_code_hint text, p_max_failed_attempts integer,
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
    END IF;
  END LOOP;
  RETURN 'invalid';
END $$;
REVOKE ALL ON FUNCTION tema.check_access_code(text, text, integer, integer, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tema.check_access_code(text, text, integer, integer, text) TO tema_app;

-- Redeems a code for an account the authentication library has just created, in one transaction:
-- re-checks the code under a row lock, raises its use count, records the redemption, makes the
-- account an author of the code's company (at the code's confidentiality ceiling, granted by the
-- issuer, who becomes the sponsor), records the consents and logs every step on the company's
-- chain. Errors (SQLSTATE): TA001 unknown code, TA002 expired, TA003 revoked, TA004 used up,
-- TA005 locked, TA006 account not eligible (not new, not active, already sponsored or joined),
-- TA007 consent to personal-data processing missing.
CREATE FUNCTION tema.consume_access_code(p_code_hash text, p_user_id uuid, p_consents jsonb,
                                         p_consent_text_version text, p_locale text, p_channel text,
                                         p_max_user_age_seconds integer, p_request_id text DEFAULT NULL)
RETURNS TABLE (membership_id uuid, company_id uuid, access_code_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, tema, audit AS $$
#variable_conflict use_column
DECLARE
  c             tema.access_codes;
  u             tema.users;
  v_status      text;
  v_membership  uuid;
  v_consent     uuid;
  v_purpose     text;
  v_granted     boolean;
  v_locale      text;
BEGIN
  PERFORM tema.assert_redemption_args(p_code_hash, p_request_id);
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'user id is required' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF p_consents IS NULL OR jsonb_typeof(p_consents) <> 'object'
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_consents) AS k(key) WHERE k.key NOT IN ('personal_data', 'ai_processing'))
     OR jsonb_typeof(p_consents -> 'personal_data') IS DISTINCT FROM 'boolean'
     OR jsonb_typeof(p_consents -> 'ai_processing') IS DISTINCT FROM 'boolean' THEN
    RAISE EXCEPTION 'consents must be {personal_data: boolean, ai_processing: boolean}'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF NOT (p_consents ->> 'personal_data')::boolean THEN
    RAISE EXCEPTION 'consent to personal-data processing is required' USING ERRCODE = 'TA007';
  END IF;
  IF p_consent_text_version IS NULL OR p_consent_text_version !~ '^[A-Za-z0-9._-]{1,64}$' THEN
    RAISE EXCEPTION 'consent text version has an invalid format' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF p_locale IS NOT NULL AND p_locale !~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$' THEN
    RAISE EXCEPTION 'locale must be a language tag or null' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF p_channel IS NULL OR p_channel NOT IN ('web', 'whatsapp', 'email', 'telegram') THEN
    RAISE EXCEPTION 'unknown channel' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF p_max_user_age_seconds IS NULL OR p_max_user_age_seconds NOT BETWEEN 1 AND 86400 THEN
    RAISE EXCEPTION 'account age limit out of range' USING ERRCODE = 'invalid_parameter_value';
  END IF;

  SELECT * INTO c FROM tema.access_codes a WHERE a.code_hash = p_code_hash FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'access code is not valid' USING ERRCODE = 'TA001';
  END IF;
  v_status := tema.access_code_status(c);
  IF v_status = 'valid' AND tema.access_code_hint_locked(c.code_hint) THEN
    v_status := 'locked';
  END IF;
  IF v_status <> 'valid' THEN
    RAISE EXCEPTION 'access code is %', v_status
      USING ERRCODE = CASE v_status WHEN 'expired' THEN 'TA002' WHEN 'revoked' THEN 'TA003'
                                    WHEN 'exhausted' THEN 'TA004' ELSE 'TA005' END;
  END IF;
  -- The person's choice, else the language the issuer set on the code, else the source locale.
  v_locale := coalesce(p_locale, c.locale, 'en');

  SELECT * INTO u FROM tema.users x WHERE x.id = p_user_id FOR UPDATE;
  IF NOT FOUND OR u.status <> 'active' OR u.sponsor_id IS NOT NULL OR u.two_factor_enabled
     OR u.created_at < now() - make_interval(secs => p_max_user_age_seconds)
     OR EXISTS (SELECT 1 FROM tema.memberships m WHERE m.user_id = u.id)
     OR EXISTS (SELECT 1 FROM tema.consents k WHERE k.user_id = u.id)
     OR EXISTS (SELECT 1 FROM tema.access_code_redemptions r WHERE r.user_id = u.id)
     OR EXISTS (SELECT 1 FROM tema.auth_sessions s WHERE s.user_id = u.id) THEN
    RAISE EXCEPTION 'this account cannot redeem an access code' USING ERRCODE = 'TA006';
  END IF;

  UPDATE tema.access_codes a SET use_count = a.use_count + 1, failed_attempts = 0 WHERE a.id = c.id;
  INSERT INTO tema.access_code_redemptions (access_code_id, company_id, user_id) VALUES (c.id, c.company_id, u.id);
  UPDATE tema.users x SET kind = c.user_kind, sponsor_id = c.issued_by, locale = v_locale WHERE x.id = u.id;
  INSERT INTO tema.memberships (user_id, role_code, company_id, max_confidentiality, granted_by)
  VALUES (u.id, 'author', c.company_id, c.max_confidentiality, c.issued_by)
  RETURNING id INTO v_membership;

  PERFORM tema.access_audit(c.company_id, 'user.created', u.id, 'author', 'user', u.id::text, NULL,
    jsonb_build_object('kind', c.user_kind, 'sponsor_id', c.issued_by::text, 'locale', v_locale), p_request_id);
  PERFORM tema.access_audit(c.company_id, 'access_code.redeemed', u.id, 'author', 'access_code', c.id::text,
    jsonb_build_object('use_count', c.use_count),
    jsonb_build_object('use_count', c.use_count + 1, 'user_id', u.id::text), p_request_id);
  PERFORM tema.access_audit(c.company_id, 'membership.granted', u.id, 'author', 'membership', v_membership::text,
    NULL,
    jsonb_build_object('user_id', u.id::text, 'role', 'author', 'company_id', c.company_id::text,
                       'max_confidentiality', c.max_confidentiality, 'granted_by', c.issued_by::text),
    p_request_id);

  FOR v_purpose, v_granted IN
    SELECT x.purpose, x.granted
      FROM (VALUES (1, 'personal_data', true),
                   (2, 'ai_processing', (p_consents ->> 'ai_processing')::boolean)) AS x(n, purpose, granted)
     ORDER BY x.n
  LOOP
    INSERT INTO tema.consents (user_id, purpose, granted, text_version, locale, channel)
    VALUES (u.id, v_purpose, v_granted, p_consent_text_version, v_locale, p_channel)
    RETURNING id INTO v_consent;
    PERFORM tema.access_audit(c.company_id, 'consent.recorded', u.id, 'author', 'consent', v_consent::text, NULL,
      jsonb_build_object('user_id', u.id::text, 'purpose', v_purpose, 'granted', v_granted,
                         'text_version', p_consent_text_version, 'channel', p_channel),
      p_request_id);
  END LOOP;

  RETURN QUERY SELECT v_membership, c.company_id, c.id;
END $$;
REVOKE ALL ON FUNCTION tema.consume_access_code(text, uuid, jsonb, text, text, text, integer, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tema.consume_access_code(text, uuid, jsonb, text, text, text, integer, text) TO tema_app;

-- ---------------------------------------------------------------------------------------------
-- 8. Memberships and redemptions
-- ---------------------------------------------------------------------------------------------

ALTER POLICY memberships_app_read ON tema.memberships
  USING (user_id = (SELECT tema.actor_id())
         OR company_id = ANY ((SELECT tema.actor_role_company_ids(
              ARRAY['top_executive', 'curator', 'department_member', 'protocol_office', 'auditor',
                    'finance_confirmer']))::uuid[]));
ALTER POLICY memberships_app_insert ON tema.memberships
  WITH CHECK (company_id = ANY ((SELECT tema.actor_role_company_ids(ARRAY['protocol_office']))::uuid[])
              AND granted_by = (SELECT tema.actor_id())
              AND user_id <> (SELECT tema.actor_id())
              AND max_confidentiality <= tema.actor_role_max_level(company_id, ARRAY['protocol_office']));
ALTER POLICY memberships_app_update ON tema.memberships
  USING (company_id = ANY ((SELECT tema.actor_role_company_ids(ARRAY['protocol_office']))::uuid[]))
  WITH CHECK (company_id = ANY ((SELECT tema.actor_role_company_ids(ARRAY['protocol_office']))::uuid[])
              AND valid_to IS NOT NULL);

ALTER POLICY access_code_redemptions_app_read ON tema.access_code_redemptions
  USING (user_id = (SELECT tema.actor_id())
         OR company_id = ANY ((SELECT tema.actor_role_company_ids(ARRAY['protocol_office', 'auditor']))::uuid[])
         OR EXISTS (SELECT 1 FROM tema.access_codes c
                     WHERE c.id = access_code_id AND c.issued_by = (SELECT tema.actor_id())));

-- migrate:down
-- forward-only: restore from backup
