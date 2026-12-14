-- migrate:up
-- Who may append what to the audit log without a bound actor (review of slice 1.1; security check
-- findings DL-F05 and DL-F06; ADR 0007 note of 2026-12-13, "writer rules").
--
-- Until now audit.append checked the actor only when the transaction had one. A session without an
-- actor could append an entry naming any person on any chain (DL-F05), a body that was not in canonical
-- form made the independent verifier fail for good (DL-F06), and the worker rule of 20261213110000
-- bound only actor_id and actor_role: any action, any subject, free text and a megabyte of it passed.
--
-- 1. audit.writer_actions: which login role may append which action, entry version and subject type
--    through audit.append when no actor is bound (and, for the worker, always). Filled by migrations
--    only. This migration registers the two audit jobs of tema_app and the three sign-in actions of
--    tema_auth. tema_worker has no row yet: no pipeline handler exists, and each slice registers the
--    actions its handlers write in the migration that adds them (docs/plans/stage-1.md §F.0.1).
-- 2. audit.append_entry(body, writer_rules): the one function that writes an entry. Internal: no login
--    role may execute it. It checks the shape as before, and now also that the body is exactly its
--    canonical text (tema.canonical_json: snake_case keys, printable ASCII strings, safe integers; RFC
--    8785 for that domain, the same text src/modules/audit/canonical.ts produces). Anything else is
--    refused, so no role can append a body the verifier would report (DL-F06), and no entry carries text
--    outside ASCII.
-- 3. audit.append(body): the entry point of the login roles, now append_entry with the writer rules:
--      tema_worker   actor_id null, actor_role system (as before); the action, entry version and
--                    subject type must be registered for it; subject_id and request_id are null or a
--                    lower-case UUID; the body is at most 4096 bytes; every value in before and after is
--                    null, a boolean, an integer of at most nine digits, or a short code
--                    ([a-z0-9_.:-]{1,64}, never 10 to 15 digits only), in arrays and objects at most
--                    three levels deep. The worker handles transcripts and file text; none of it fits.
--      tema_app      without an actor: actor_id null, actor_role system, the holding's chain, and an
--                    action registered for it (the audit jobs). With an actor: the rules of
--                    20261212150000 (the entry names that actor, in the actor's companies and roles).
--      tema_auth     without an actor: a registered sign-in action about a user on the holding's chain,
--                    actor_role null. auth.signed_in and auth.signed_out name the user they are about;
--                    auth.signed_in must name a session of that user that exists; auth.sign_in_failed
--                    names no actor. The authentication role binds no actor: with one it is refused.
--      tema_owner    as before (the seed and migrations; the owner is not bound by any rule here).
--      anyone else   refused.
-- 4. tema.access_audit, the database's own writer (SECURITY DEFINER functions and triggers of the
--    access migrations: redemption, account events, lock-outs), calls audit.append_entry without the
--    writer rules: those entries name people in transactions that have no actor by design, and their
--    callers decide what is written, not the session.
--
-- Additive (skill audit-log): the ten body keys, the hash formula, the tables and every stored row are
-- untouched; the functions only refuse more. Verified against a checkpoint taken before this migration
-- (tests/audit-writer-rules.test.ts). What stays open from DL-F05: a session that sets tema.actor_id by
-- hand acts as that person, for reads and for entries; the application role is trusted to bind the
-- actor (docs/audit/VERIFY.md).
--
-- Down path: restore from backup (forward-only). The down section fails on purpose.

-- ---------------------------------------------------------------------------------------------
-- 1. The registry of what a login role appends by itself
-- ---------------------------------------------------------------------------------------------

CREATE TABLE audit.writer_actions (
  writer         text NOT NULL CHECK (writer IN ('tema_app', 'tema_auth', 'tema_worker')),
  action         text NOT NULL CHECK (action ~ '^[a-z][a-z0-9_]{0,62}(\.[a-z][a-z0-9_]{0,62})+$'),
  entry_version  integer NOT NULL CHECK (entry_version BETWEEN 1 AND 999999999),
  subject_type   text NOT NULL CHECK (subject_type ~ '^[a-z][a-z0-9_]{0,62}$'),
  PRIMARY KEY (writer, action, entry_version, subject_type)
);
COMMENT ON TABLE audit.writer_actions IS
  'Which login role may append which action through audit.append without a bound actor (the worker: always). Filled by migrations only.';

-- Insert-only: an action is registered by a migration and never changed or withdrawn in place.
CREATE TRIGGER writer_actions_no_change BEFORE UPDATE OR DELETE ON audit.writer_actions
  FOR EACH ROW EXECUTE FUNCTION tema.reject_change();
CREATE TRIGGER writer_actions_no_truncate BEFORE TRUNCATE ON audit.writer_actions
  FOR EACH STATEMENT EXECUTE FUNCTION tema.reject_change();
ALTER TABLE audit.writer_actions ENABLE ALWAYS TRIGGER writer_actions_no_change;
ALTER TABLE audit.writer_actions ENABLE ALWAYS TRIGGER writer_actions_no_truncate;

ALTER TABLE audit.writer_actions ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON audit.writer_actions TO tema_auditor;
CREATE POLICY writer_actions_auditor ON audit.writer_actions FOR SELECT TO tema_auditor USING (true);

INSERT INTO audit.writer_actions (writer, action, entry_version, subject_type) VALUES
  -- The audit jobs (src/worker/jobs/audit-checkpoint.ts, audit-verify.ts) and `pnpm audit:checkpoint`.
  ('tema_app',  'audit.checkpoint_created', 1, 'audit_anchor'),
  ('tema_app',  'audit.chain_verified',     1, 'audit_log'),
  -- Sign-in and sign-out (src/modules/access/auth-audit.ts).
  ('tema_auth', 'auth.signed_in',           1, 'user'),
  ('tema_auth', 'auth.sign_in_failed',      1, 'user'),
  ('tema_auth', 'auth.signed_out',          1, 'user');

-- ---------------------------------------------------------------------------------------------
-- 2. What a worker entry may carry in before and after
-- ---------------------------------------------------------------------------------------------

-- Null, a boolean, an integer of at most nine digits, a short lower-case code (an ID, a hash, an enum
-- value, a version), or arrays and objects of these, at most three levels deep. A string of 10 to 15
-- digits is refused: it reads as a phone number or a personal identification number.
CREATE FUNCTION audit.worker_value_ok(p_value jsonb, p_depth integer) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog, audit AS $$
DECLARE
  v_type  text := jsonb_typeof(p_value);
  v_text  text;
  v_item  jsonb;
BEGIN
  IF p_value IS NULL OR v_type = 'null' OR v_type = 'boolean' THEN
    RETURN true;
  ELSIF v_type = 'number' THEN
    RETURN (p_value #>> '{}') ~ '^(0|-?[1-9][0-9]{0,8})$';
  ELSIF v_type = 'string' THEN
    v_text := p_value #>> '{}';
    RETURN v_text ~ '^[a-z0-9_.:-]{1,64}$' AND v_text !~ '^[0-9]{10,15}$';
  ELSIF p_depth >= 3 THEN
    RETURN false;
  ELSIF v_type = 'array' THEN
    FOR v_item IN SELECT e.value FROM jsonb_array_elements(p_value) e LOOP
      IF NOT audit.worker_value_ok(v_item, p_depth + 1) THEN RETURN false; END IF;
    END LOOP;
    RETURN true;
  ELSIF v_type = 'object' THEN
    FOR v_item IN SELECT e.value FROM jsonb_each(p_value) e LOOP
      IF NOT audit.worker_value_ok(v_item, p_depth + 1) THEN RETURN false; END IF;
    END LOOP;
    RETURN true;
  END IF;
  RETURN false;
END $$;
REVOKE ALL ON FUNCTION audit.worker_value_ok(jsonb, integer) FROM PUBLIC;

-- ---------------------------------------------------------------------------------------------
-- 3. The one writer, and the login roles' entry point
-- ---------------------------------------------------------------------------------------------

CREATE FUNCTION audit.append_entry(p_body text, p_writer_rules boolean)
RETURNS TABLE (entry_id bigint, seq bigint, hash text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, audit, tema AS $$
DECLARE
  uuid_re     constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  b           jsonb;
  v_key       text;
  v_tx_actor  uuid := tema.actor_id();
  v_writer    text := session_user;
  v_actor     uuid;
  v_role      text;
  v_company   uuid;
  v_subject   text;
  v_prev      text;
  v_seq       bigint;
  v_at        timestamptz;
  v_at_text   text;
  v_hash      text;
  v_id        bigint;
BEGIN
  IF p_body IS NULL THEN
    RAISE EXCEPTION 'audit body is required' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  b := p_body::jsonb;
  IF jsonb_typeof(b) <> 'object' THEN
    RAISE EXCEPTION 'audit body must be a JSON object' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  FOR v_key IN SELECT jsonb_object_keys(b) LOOP
    IF v_key NOT IN ('v', 'company_id', 'action', 'actor_id', 'actor_role', 'subject_type', 'subject_id',
                     'before', 'after', 'request_id') THEN
      RAISE EXCEPTION 'audit body has an unknown key %', v_key USING ERRCODE = 'invalid_parameter_value';
    END IF;
  END LOOP;
  IF jsonb_typeof(b -> 'v') IS DISTINCT FROM 'number' OR (b ->> 'v') !~ '^[1-9][0-9]{0,8}$' THEN
    RAISE EXCEPTION 'audit body v must be a positive integer' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF jsonb_typeof(b -> 'company_id') IS DISTINCT FROM 'string' OR (b ->> 'company_id') !~ uuid_re THEN
    RAISE EXCEPTION 'audit body company_id must be a lower-case UUID' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF jsonb_typeof(b -> 'action') IS DISTINCT FROM 'string' THEN
    RAISE EXCEPTION 'audit body action must be a string' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  FOREACH v_key IN ARRAY ARRAY['actor_id', 'actor_role', 'subject_type', 'subject_id', 'request_id'] LOOP
    IF b ? v_key AND jsonb_typeof(b -> v_key) NOT IN ('string', 'null') THEN
      RAISE EXCEPTION 'audit body % must be a string or null', v_key USING ERRCODE = 'invalid_parameter_value';
    END IF;
  END LOOP;
  IF (b ->> 'actor_id') IS NOT NULL AND (b ->> 'actor_id') !~ uuid_re THEN
    RAISE EXCEPTION 'audit body actor_id must be a lower-case UUID' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  v_company := (b ->> 'company_id')::uuid;
  v_actor := (b ->> 'actor_id')::uuid;
  v_role := b ->> 'actor_role';
  v_subject := b ->> 'subject_id';
  IF v_role IS NOT NULL AND v_role <> 'system' AND NOT EXISTS (SELECT 1 FROM tema.roles r WHERE r.code = v_role) THEN
    RAISE EXCEPTION 'audit body actor_role % is not a role', v_role USING ERRCODE = 'invalid_parameter_value';
  END IF;
  -- New (DL-F06), after the shape checks above so that each of them keeps its own message: the stored
  -- text must be the canonical text, or the verifier reports the entry for good. tema.canonical_json
  -- raises on a value outside its domain (a key that is not snake_case, a string outside printable
  -- ASCII, a number that is not a safe integer).
  IF p_body IS DISTINCT FROM tema.canonical_json(b) THEN
    RAISE EXCEPTION 'audit body is not in canonical form' USING ERRCODE = 'invalid_parameter_value';
  END IF;

  -- New: what the session's login role may append by itself. `session_user`, not `current_user`:
  -- inside this SECURITY DEFINER function current_user is its owner.
  IF p_writer_rules THEN
    IF v_writer = 'tema_worker' THEN
      -- The worker is not a person and acts for nobody, whatever it sets as the transaction's actor.
      IF v_actor IS NOT NULL OR v_role IS DISTINCT FROM 'system' THEN
        RAISE EXCEPTION 'the worker role appends only entries with actor_id null and actor_role system'
          USING ERRCODE = 'insufficient_privilege';
      END IF;
      IF NOT EXISTS (SELECT 1 FROM audit.writer_actions w
                      WHERE w.writer = v_writer AND w.action = b ->> 'action'
                        AND w.entry_version = (b ->> 'v')::integer
                        AND w.subject_type = b ->> 'subject_type') THEN
        RAISE EXCEPTION 'the worker role may not append this action, entry version and subject type'
          USING ERRCODE = 'insufficient_privilege';
      END IF;
      IF (v_subject IS NOT NULL AND v_subject !~ uuid_re)
         OR ((b ->> 'request_id') IS NOT NULL AND (b ->> 'request_id') !~ uuid_re) THEN
        RAISE EXCEPTION 'a worker entry has a subject_id and a request_id that are null or a lower-case UUID'
          USING ERRCODE = 'insufficient_privilege';
      END IF;
      IF octet_length(p_body) > 4096 THEN
        RAISE EXCEPTION 'a worker entry is at most 4096 bytes' USING ERRCODE = 'insufficient_privilege';
      END IF;
      IF NOT (audit.worker_value_ok(b -> 'before', 0) AND audit.worker_value_ok(b -> 'after', 0)) THEN
        RAISE EXCEPTION 'a worker entry carries IDs, short codes, small integers and booleans only'
          USING ERRCODE = 'insufficient_privilege';
      END IF;
    ELSIF v_writer = 'tema_auth' THEN
      IF v_tx_actor IS NOT NULL THEN
        RAISE EXCEPTION 'the authentication role appends no entry in a transaction bound to an actor'
          USING ERRCODE = 'insufficient_privilege';
      END IF;
      IF v_role IS NOT NULL OR v_company IS DISTINCT FROM tema.holding_id()
         OR NOT EXISTS (SELECT 1 FROM audit.writer_actions w
                         WHERE w.writer = v_writer AND w.action = b ->> 'action'
                           AND w.entry_version = (b ->> 'v')::integer
                           AND w.subject_type = b ->> 'subject_type') THEN
        RAISE EXCEPTION 'the authentication role appends only its sign-in actions, about a user, on the holding''s chain'
          USING ERRCODE = 'insufficient_privilege';
      END IF;
      IF (b ->> 'action') = 'auth.sign_in_failed' THEN
        -- Nobody was authenticated; the subject, if the request named an account, is that account.
        IF v_actor IS NOT NULL OR (v_subject IS NOT NULL AND v_subject !~ uuid_re) THEN
          RAISE EXCEPTION 'a failed sign-in names no actor' USING ERRCODE = 'insufficient_privilege';
        END IF;
      ELSE
        -- A person signs in and out only as themself.
        IF v_actor IS NULL OR v_subject IS DISTINCT FROM v_actor::text THEN
          RAISE EXCEPTION 'a sign-in or sign-out entry names the user it is about as its actor'
            USING ERRCODE = 'insufficient_privilege';
        END IF;
        IF (b ->> 'action') = 'auth.signed_in' AND NOT EXISTS (
             SELECT 1 FROM tema.auth_sessions s
              WHERE s.user_id = v_actor AND s.id::text = b #>> '{after,session_id}') THEN
          RAISE EXCEPTION 'a sign-in entry names a session of that user' USING ERRCODE = 'insufficient_privilege';
        END IF;
      END IF;
    ELSIF v_writer = 'tema_app' THEN
      IF v_tx_actor IS NULL THEN
        IF v_actor IS NOT NULL OR v_role IS DISTINCT FROM 'system' THEN
          RAISE EXCEPTION 'without a transaction actor the application role appends only entries with actor_id null and actor_role system'
            USING ERRCODE = 'insufficient_privilege';
        END IF;
        IF v_company IS DISTINCT FROM tema.holding_id()
           OR NOT EXISTS (SELECT 1 FROM audit.writer_actions w
                           WHERE w.writer = v_writer AND w.action = b ->> 'action'
                             AND w.entry_version = (b ->> 'v')::integer
                             AND w.subject_type = b ->> 'subject_type') THEN
          RAISE EXCEPTION 'without a transaction actor the application role appends only its registered system actions, on the holding''s chain'
            USING ERRCODE = 'insufficient_privilege';
        END IF;
      END IF;
    ELSIF v_writer <> 'tema_owner' THEN
      RAISE EXCEPTION 'role % may not append to the audit log', v_writer USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;

  IF v_tx_actor IS NOT NULL THEN
    IF v_actor IS NULL AND v_role IS DISTINCT FROM 'system' THEN
      RAISE EXCEPTION 'an entry without an actor must have actor_role system'
        USING ERRCODE = 'insufficient_privilege';
    ELSIF v_actor IS NOT NULL AND v_actor <> v_tx_actor THEN
      RAISE EXCEPTION 'audit entry actor does not match the transaction actor'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    -- The chain must be one of the actor's companies, or the holding's (account events).
    IF v_company IS DISTINCT FROM tema.holding_id() AND NOT (v_company = ANY (tema.actor_company_ids())) THEN
      RAISE EXCEPTION 'audit entry company is outside the transaction actor''s companies'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    -- A named role must be held by the actor in that company (staff roles with a second factor).
    IF v_actor IS NOT NULL AND v_role IS NOT NULL
       AND NOT (v_company = ANY (tema.actor_role_company_ids(ARRAY[v_role]))) THEN
      RAISE EXCEPTION 'audit entry role % is not held by the actor in that company', v_role
        USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;

  INSERT INTO audit.chain_heads AS h (company_id, seq, hash)
  VALUES (v_company, 0, repeat('0', 64))
  ON CONFLICT (company_id) DO NOTHING;

  SELECT h.seq, h.hash INTO v_seq, v_prev FROM audit.chain_heads h WHERE h.company_id = v_company FOR UPDATE;
  v_seq := v_seq + 1;
  v_at := clock_timestamp();
  v_at_text := to_char(v_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"');
  v_hash := encode(sha256(convert_to(v_prev || '|' || v_seq::text || '|' || v_at_text || '|' || p_body, 'UTF8')), 'hex');

  INSERT INTO audit.entries (company_id, seq, at, at_text, actor_id, actor_role, action, entry_version,
                             subject_type, subject_id, before, after, request_id, body, prev_hash, hash)
  VALUES (v_company, v_seq, v_at, v_at_text, v_actor, v_role, b ->> 'action', (b ->> 'v')::integer,
          b ->> 'subject_type', b ->> 'subject_id', b -> 'before', b -> 'after', b ->> 'request_id',
          p_body, v_prev, v_hash)
  RETURNING id INTO v_id;

  UPDATE audit.chain_heads h SET seq = v_seq, hash = v_hash WHERE h.company_id = v_company;
  RETURN QUERY SELECT v_id, v_seq, v_hash;
END $$;
-- Internal: only the owner's SECURITY DEFINER functions call it.
REVOKE ALL ON FUNCTION audit.append_entry(text, boolean) FROM PUBLIC;

-- The entry point of the login roles: the same signature and grants as before, now always with the
-- writer rules.
CREATE OR REPLACE FUNCTION audit.append(p_body text) RETURNS TABLE (entry_id bigint, seq bigint, hash text)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, audit AS $$
  SELECT e.entry_id, e.seq, e.hash FROM audit.append_entry(p_body, true) e
$$;

-- The database's own writer: entries decided by the SECURITY DEFINER functions and triggers of the
-- access migrations, not by the session. Same body as in 20261212120000; it now calls append_entry.
CREATE OR REPLACE FUNCTION tema.access_audit(p_company_id uuid, p_action text, p_actor_id uuid, p_actor_role text,
                                             p_subject_type text, p_subject_id text, p_before jsonb, p_after jsonb,
                                             p_request_id text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, tema, audit AS $$
BEGIN
  IF p_company_id IS NULL THEN
    RAISE EXCEPTION 'no company chain for audit action %', p_action USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  PERFORM 1 FROM audit.append_entry(tema.canonical_json(jsonb_build_object(
    'v', 1,
    'company_id', p_company_id::text,
    'action', p_action,
    'actor_id', p_actor_id::text,
    'actor_role', p_actor_role,
    'subject_type', p_subject_type,
    'subject_id', p_subject_id,
    'before', p_before,
    'after', p_after,
    'request_id', p_request_id)), false);
END $$;

-- migrate:down
DO $$ BEGIN
  RAISE EXCEPTION 'forward-only migration: restore from backup (docs/OPERATIONS.md)';
END $$;
