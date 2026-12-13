-- migrate:up
-- The worker role, the job outbox and the worker rule of audit.append (docs/plans/stage-1.md slice 1.1,
-- §B "Job outbox", §E.1; ADR 0007 note of 2026-12-13).
--
-- 1. tema_worker, the fifth role, runs the pipeline handlers of the worker. It is created by
--    `pnpm db:bootstrap` from DATABASE_WORKER_URL (NOINHERIT, NOBYPASSRLS, a member of no role); this
--    migration refuses to run without it, so a missing variable can never fall back to tema_app.
--    It sees rows only through policies written TO tema_worker. In this migration: the reference data
--    (companies, business lines, departments, stages) and an insert into the job outbox. It has no
--    privilege on schema pgboss, on people, sign-in data, consents, settings tables or audit tables,
--    and may execute audit.append, tema.effective_settings and tema.holding_id. Later slices add one policy per table
--    they create (§E.1 table).
-- 2. tema.job_outbox: every pipeline job is enqueued here, in the transaction of the state change that
--    causes it; the worker's dispatcher (src/worker/dispatcher.ts, as tema_app without an actor) hands
--    each row to pg-boss in one transaction with setting `dispatched_at`. The payload CHECK admits IDs,
--    hashes, integer revisions and a trigger code only: free text cannot be enqueued. Insert-only,
--    except the one-time `dispatched_at`. No policy for people: an actor-bound transaction may enqueue
--    but not read the outbox.
-- 3. audit.append: when the session user is tema_worker, an entry must have actor_id null and
--    actor_role 'system'. `session_user`, not `current_user`: inside this SECURITY DEFINER function
--    current_user is its owner. Behaviour only: the ten body keys, the hash formula and the verifier
--    are unchanged, and no stored row is read differently or rewritten (additive change, skill
--    audit-log; verified against a checkpoint taken before this migration, tests/audit-worker-rule.test.ts).
--
-- Down path: restore from backup (forward-only). The down section fails on purpose.

-- ---------------------------------------------------------------------------------------------
-- 1. The role: present, powerless, a member of nothing; it may connect and see two schemas
-- ---------------------------------------------------------------------------------------------

DO $$
DECLARE
  r record;
BEGIN
  SELECT oid, rolsuper, rolinherit, rolbypassrls, rolcreaterole, rolcreatedb, rolreplication
    INTO r FROM pg_catalog.pg_roles WHERE rolname = 'tema_worker';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'role tema_worker does not exist: set DATABASE_WORKER_URL and run pnpm db:bootstrap first (docs/OPERATIONS.md)';
  END IF;
  IF r.rolsuper OR r.rolinherit OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication THEN
    RAISE EXCEPTION 'role tema_worker must be NOSUPERUSER NOINHERIT NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION: run pnpm db:bootstrap';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members m WHERE m.member = r.oid) THEN
    RAISE EXCEPTION 'role tema_worker must be a member of no other role';
  END IF;
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO tema_worker', current_database());
END $$;

GRANT USAGE ON SCHEMA tema, audit TO tema_worker;

-- Reference data without personal data (§E.1): all rows.
GRANT SELECT ON tema.companies, tema.business_lines, tema.departments, tema.stages TO tema_worker;
CREATE POLICY companies_worker_read ON tema.companies FOR SELECT TO tema_worker USING (true);
CREATE POLICY business_lines_worker_read ON tema.business_lines FOR SELECT TO tema_worker USING (true);
CREATE POLICY departments_worker_read ON tema.departments FOR SELECT TO tema_worker USING (true);
CREATE POLICY stages_worker_read ON tema.stages FOR SELECT TO tema_worker USING (true);

-- Settings are read only through the accessors (tema.setting and tema.ai_switches follow in
-- 20261213120000_settings_accessors.sql); the log only through audit.append. System entries go on the
-- holding's chain, so the worker may ask for the holding's id.
GRANT EXECUTE ON FUNCTION tema.effective_settings(uuid), tema.holding_id(), audit.append(text) TO tema_worker;

-- ---------------------------------------------------------------------------------------------
-- 2. The job outbox
-- ---------------------------------------------------------------------------------------------

-- The shape of a job payload per queue (§E.2) and its values: lower-case UUIDs, hex SHA-256, integer
-- revisions and a trigger code from the list below. src/platform/jobs.ts holds the same rules as Zod
-- schemas (tests/job-payloads.test.ts checks both). Trigger codes are technical: why a job was
-- enqueued, never a person's words.
CREATE FUNCTION tema.job_payload_valid(p_queue text, p_payload jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog AS $$
DECLARE
  uuid_re   constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  triggers  constant text[] := ARRAY['upload', 'scan_clean', 'segments_changed', 'registration', 'resubmission',
                                     'manual', 'signature_update', 'schedule', 'run_now',
                                     'translate_kk', 'translate_ru', 'translate_en'];
  v_keys    text[];
  v_want    text[];
  v_key     text;
  v_value   jsonb;
BEGIN
  IF p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' THEN
    RETURN false;
  END IF;
  v_want := CASE p_queue
    WHEN 'intake.scan'          THEN ARRAY['attachment_id', 'sha256', 'trigger']
    WHEN 'intake.parse'         THEN ARRAY['attachment_id', 'sha256', 'trigger']
    WHEN 'intake.transcribe'    THEN ARRAY['attachment_id', 'sha256', 'trigger']
    WHEN 'attachments.rescan'   THEN ARRAY['attachment_id', 'sha256', 'trigger']
    WHEN 'intake.draft_card'    THEN ARRAY['sha256', 'submission_id', 'trigger']
    WHEN 'scoring.score'        THEN ARRAY['revision', 'topic_id', 'trigger']
    WHEN 'duplicates.search'    THEN ARRAY['revision', 'topic_id', 'trigger']
    WHEN 'content.translate'    THEN ARRAY['content_text_id', 'trigger']
    WHEN 'retention.sweep'      THEN ARRAY['trigger']
    WHEN 'storage.orphan_sweep' THEN ARRAY['trigger']
    WHEN 'llm.ledger_reconcile' THEN ARRAY['trigger']
  END;
  IF v_want IS NULL THEN
    RETURN false;
  END IF;
  SELECT coalesce(array_agg(k ORDER BY k COLLATE "C"), ARRAY[]::text[]) INTO v_keys FROM jsonb_object_keys(p_payload) k;
  IF v_keys IS DISTINCT FROM v_want THEN
    RETURN false;
  END IF;
  FOR v_key, v_value IN SELECT e.key, e.value FROM jsonb_each(p_payload) e LOOP
    IF v_key IN ('submission_id', 'topic_id', 'attachment_id', 'score_id', 'content_text_id') THEN
      IF jsonb_typeof(v_value) <> 'string' OR (v_value #>> '{}') !~ uuid_re THEN RETURN false; END IF;
    ELSIF v_key = 'sha256' THEN
      IF jsonb_typeof(v_value) <> 'string' OR (v_value #>> '{}') !~ '^[0-9a-f]{64}$' THEN RETURN false; END IF;
    ELSIF v_key = 'revision' THEN
      IF jsonb_typeof(v_value) <> 'number' OR (v_value #>> '{}') !~ '^[1-9][0-9]{0,8}$' THEN RETURN false; END IF;
    ELSIF v_key = 'trigger' THEN
      IF jsonb_typeof(v_value) <> 'string' OR NOT ((v_value #>> '{}') = ANY (triggers)) THEN RETURN false; END IF;
    ELSE
      RETURN false;
    END IF;
  END LOOP;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION tema.job_payload_valid(text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tema.job_payload_valid(text, jsonb) TO tema_app, tema_worker;

CREATE TABLE tema.job_outbox (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  queue          text NOT NULL CHECK (queue IN (
                   'intake.scan', 'intake.parse', 'intake.transcribe', 'intake.draft_card', 'scoring.score',
                   'duplicates.search', 'content.translate', 'attachments.rescan', 'retention.sweep',
                   'storage.orphan_sweep', 'llm.ledger_reconcile')),
  singleton_key  text NOT NULL CHECK (singleton_key ~ '^[a-z0-9_:.-]{1,200}$'),
  payload        jsonb NOT NULL,
  start_after    timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  dispatched_at  timestamptz,
  CONSTRAINT job_outbox_payload_check CHECK (tema.job_payload_valid(queue, payload)),
  CONSTRAINT job_outbox_dispatched_after_created CHECK (dispatched_at IS NULL OR dispatched_at >= created_at)
);
COMMENT ON TABLE tema.job_outbox IS
  'Pipeline jobs, enqueued in the transaction of the state change; handed to pg-boss once by the dispatcher (docs/plans/stage-1.md §E.1).';

-- One waiting row per queue and singleton key: a second enqueue of the same job is a no-op
-- (INSERT ... ON CONFLICT DO NOTHING; the worker role may insert but not read, so no conflict target).
CREATE UNIQUE INDEX job_outbox_pending_singleton ON tema.job_outbox (queue, singleton_key)
  WHERE dispatched_at IS NULL;
-- The dispatcher's scan: undispatched rows in insertion order.
CREATE INDEX job_outbox_pending ON tema.job_outbox (id) WHERE dispatched_at IS NULL;

-- Insert-only, plus the one-time dispatch mark: nothing else changes, and the database sets the time.
CREATE FUNCTION tema.job_outbox_dispatch_only() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF OLD.dispatched_at IS NOT NULL THEN
    RAISE EXCEPTION 'job_outbox row % is already dispatched', OLD.id USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.dispatched_at IS NULL THEN
    RAISE EXCEPTION 'the only change to a job_outbox row is setting dispatched_at' USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW.id, NEW.queue, NEW.singleton_key, NEW.payload, NEW.start_after, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.queue, OLD.singleton_key, OLD.payload, OLD.start_after, OLD.created_at) THEN
    RAISE EXCEPTION 'the only change to a job_outbox row is setting dispatched_at' USING ERRCODE = 'check_violation';
  END IF;
  NEW.dispatched_at := now();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION tema.job_outbox_dispatch_only() FROM PUBLIC;

CREATE TRIGGER job_outbox_dispatch_only BEFORE UPDATE ON tema.job_outbox
  FOR EACH ROW EXECUTE FUNCTION tema.job_outbox_dispatch_only();
CREATE TRIGGER job_outbox_no_delete BEFORE DELETE ON tema.job_outbox
  FOR EACH ROW EXECUTE FUNCTION tema.reject_change();
CREATE TRIGGER job_outbox_no_truncate BEFORE TRUNCATE ON tema.job_outbox
  FOR EACH STATEMENT EXECUTE FUNCTION tema.reject_change();
ALTER TABLE tema.job_outbox ENABLE ALWAYS TRIGGER job_outbox_dispatch_only;
ALTER TABLE tema.job_outbox ENABLE ALWAYS TRIGGER job_outbox_no_delete;
ALTER TABLE tema.job_outbox ENABLE ALWAYS TRIGGER job_outbox_no_truncate;

-- Wakes the dispatcher (LISTEN tema_job_outbox). Delivered at commit, so a rolled-back enqueue never
-- wakes anyone; the payload is the queue name only.
CREATE FUNCTION tema.job_outbox_notify() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  PERFORM pg_notify('tema_job_outbox', NEW.queue);
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION tema.job_outbox_notify() FROM PUBLIC;
CREATE TRIGGER job_outbox_notify AFTER INSERT ON tema.job_outbox
  FOR EACH ROW EXECUTE FUNCTION tema.job_outbox_notify();

-- Grants: both roles insert the job columns only; tema_app (the dispatcher) reads and marks dispatched.
GRANT INSERT (queue, singleton_key, payload, start_after) ON tema.job_outbox TO tema_app, tema_worker;
GRANT SELECT, UPDATE (dispatched_at) ON tema.job_outbox TO tema_app;

ALTER TABLE tema.job_outbox ENABLE ROW LEVEL SECURITY;
CREATE POLICY job_outbox_app_insert ON tema.job_outbox FOR INSERT TO tema_app
  WITH CHECK (dispatched_at IS NULL);
CREATE POLICY job_outbox_worker_insert ON tema.job_outbox FOR INSERT TO tema_worker
  WITH CHECK (dispatched_at IS NULL);
-- No policy for people: only a transaction without an actor (the dispatcher) reads and dispatches.
CREATE POLICY job_outbox_dispatcher_read ON tema.job_outbox FOR SELECT TO tema_app
  USING ((SELECT tema.actor_id()) IS NULL);
CREATE POLICY job_outbox_dispatcher_update ON tema.job_outbox FOR UPDATE TO tema_app
  USING ((SELECT tema.actor_id()) IS NULL AND dispatched_at IS NULL)
  WITH CHECK ((SELECT tema.actor_id()) IS NULL);

-- ---------------------------------------------------------------------------------------------
-- 3. audit.append: the worker writes only as the system (same hash formula and body as before)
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
  -- New (slice 1.1): the worker role is not a person and acts for nobody. Whatever it sets as the
  -- transaction's actor, its entries name no actor and the role 'system'.
  IF session_user = 'tema_worker' AND (v_actor IS NOT NULL OR v_role IS DISTINCT FROM 'system') THEN
    RAISE EXCEPTION 'the worker role appends only entries with actor_id null and actor_role system'
      USING ERRCODE = 'insufficient_privilege';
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

-- migrate:down
DO $$ BEGIN
  RAISE EXCEPTION 'forward-only migration: restore from backup (docs/OPERATIONS.md)';
END $$;
