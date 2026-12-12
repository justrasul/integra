-- migrate:up
-- Company scope of the audit schema for the application role (review findings security-01,
-- security-07 and audit-append-no-company-scope; ADR 0006 "row-level security is the backstop",
-- ADR 0007 §2 amendment of 2026-12-12).
--
-- The foundation's read policies combined two independent checks: tema.actor_company_ids() (the
-- companies of ANY active membership, the author role included) and tema.actor_has_role(role) (the
-- role held ANYWHERE, second factor ignored). A protocol officer of company A who is also an author
-- in company B therefore read B's decisions log. The policies below use the role-scoped helper
-- tema.actor_role_company_ids(roles) of the access migration instead: the companies (with their
-- descendants) where the actor holds one of the roles, staff roles only while a second factor is on.
-- The role sets mirror the policy module (src/modules/access/policy.ts): audit.read = auditor,
-- protocol office, top executive; read events stay with the auditor alone, as before.
--
-- audit.append also learns the company scope of an actor-bound transaction: an entry goes on the
-- chain of a company of the actor (or the holding's chain, where account events live), and a named
-- role must be one the actor holds in that company. Actor-less transactions (worker, redemption,
-- authentication role) are unchanged. The hash formula and the body shape are unchanged; no audit
-- row is read differently or rewritten (additive change, skill audit-log).
--
-- Dictionaries and settings keep their membership-based read policies on purpose: every member of a
-- company, authors included, may read that company's dictionaries (authors will pick business lines
-- and departments from Stage 1). The application filters lists by the dictionary.read scope.
--
-- Down path: restore from backup (forward-only). The down section fails on purpose, so that
-- `dbmate rollback` cannot report success while leaving the schema in place (finding data-ops-12).

-- ---------------------------------------------------------------------------------------------
-- 1. Reads of the audit log by the application role
-- ---------------------------------------------------------------------------------------------

ALTER POLICY entries_app_read ON audit.entries
  USING (company_id = ANY ((SELECT tema.actor_role_company_ids(
           ARRAY['auditor', 'protocol_office', 'top_executive']))::uuid[]));

ALTER POLICY read_events_app_read ON audit.read_events
  USING (company_id = ANY ((SELECT tema.actor_role_company_ids(ARRAY['auditor']))::uuid[]));

ALTER POLICY read_batches_app_read ON audit.read_batches
  USING (company_id = ANY ((SELECT tema.actor_role_company_ids(
           ARRAY['auditor', 'protocol_office', 'top_executive']))::uuid[]));

-- A read event names the company and the role under which the actor looked: the role must be held in
-- that company (authors need no second factor, staff do). Without a role, any company of the actor.
ALTER POLICY read_events_app_insert ON audit.read_events
  WITH CHECK (actor_id = (SELECT tema.actor_id())
              AND CASE WHEN actor_role IS NULL
                       THEN company_id = ANY ((SELECT tema.actor_company_ids())::uuid[])
                       ELSE company_id = ANY (tema.actor_role_company_ids(ARRAY[actor_role]))
                  END);

-- Approvals are visible with the version they approve (the version's own read policy applies).
ALTER POLICY config_approvals_app_read ON tema.config_approvals
  USING ((SELECT tema.actor_id()) IS NOT NULL
         AND EXISTS (SELECT 1 FROM tema.config_versions v WHERE v.id = config_version_id));

-- ---------------------------------------------------------------------------------------------
-- 2. audit.append: the company and role of an actor-bound entry (same hash formula as before)
-- ---------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION audit.append(p_body text) RETURNS TABLE (entry_id bigint, seq bigint, hash text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, audit, tema AS $$
DECLARE
  uuid_re     constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  b           jsonb;
  v_key       text;
  v_tx_actor  uuid := tema.actor_id();
  v_actor     uuid;
  v_role      text;
  v_company   uuid;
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
  IF v_role IS NOT NULL AND v_role <> 'system' AND NOT EXISTS (SELECT 1 FROM tema.roles r WHERE r.code = v_role) THEN
    RAISE EXCEPTION 'audit body actor_role % is not a role', v_role USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF v_tx_actor IS NOT NULL THEN
    IF v_actor IS NULL AND v_role IS DISTINCT FROM 'system' THEN
      RAISE EXCEPTION 'an entry without an actor must have actor_role system'
        USING ERRCODE = 'insufficient_privilege';
    ELSIF v_actor IS NOT NULL AND v_actor <> v_tx_actor THEN
      RAISE EXCEPTION 'audit entry actor does not match the transaction actor'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    -- New: the chain must be one of the actor's companies, or the holding's (account events).
    IF v_company IS DISTINCT FROM tema.holding_id() AND NOT (v_company = ANY (tema.actor_company_ids())) THEN
      RAISE EXCEPTION 'audit entry company is outside the transaction actor''s companies'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    -- New: a named role must be held by the actor in that company (staff roles with a second factor).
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

-- migrate:down
DO $$ BEGIN
  RAISE EXCEPTION 'forward-only migration: restore from backup (docs/OPERATIONS.md)';
END $$;
