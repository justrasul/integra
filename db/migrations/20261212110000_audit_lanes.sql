-- migrate:up
-- Audit lanes (ADR 0007): a hardened decisions-lane append, sealing of the reads lane into Merkle
-- batches, and anchors for external witnesses. How the pieces are verified: docs/audit/VERIFY.md.
--
-- Everything here is additive: no audit row is rewritten. Functions that write audit tables run as
-- the owner (SECURITY DEFINER) with a fixed search_path and validate every argument; the actor is
-- always derived from tema.actor_id(), never taken from the caller.

-- ---------------------------------------------------------------------------------------------
-- 1. Always-on guards
-- ---------------------------------------------------------------------------------------------

-- ENABLE ALWAYS: the insert-only triggers fire even under session_replication_role = replica
-- (research 07 §1). Only the table owner or a superuser can still switch them off, and the
-- external checkpoints exist to make that detectable.
ALTER TABLE audit.entries ENABLE ALWAYS TRIGGER entries_insert_only;
ALTER TABLE audit.entries ENABLE ALWAYS TRIGGER entries_no_truncate;
ALTER TABLE audit.read_events ENABLE ALWAYS TRIGGER read_events_insert_only;
ALTER TABLE audit.read_batches ENABLE ALWAYS TRIGGER read_batches_insert_only;
ALTER TABLE audit.anchors ENABLE ALWAYS TRIGGER anchors_insert_only;

CREATE TRIGGER read_events_no_truncate BEFORE TRUNCATE ON audit.read_events
  FOR EACH STATEMENT EXECUTE FUNCTION tema.reject_change();
CREATE TRIGGER read_batches_no_truncate BEFORE TRUNCATE ON audit.read_batches
  FOR EACH STATEMENT EXECUTE FUNCTION tema.reject_change();
CREATE TRIGGER anchors_no_truncate BEFORE TRUNCATE ON audit.anchors
  FOR EACH STATEMENT EXECUTE FUNCTION tema.reject_change();
CREATE TRIGGER chain_heads_no_truncate BEFORE TRUNCATE ON audit.chain_heads
  FOR EACH STATEMENT EXECUTE FUNCTION tema.reject_change();
ALTER TABLE audit.read_events ENABLE ALWAYS TRIGGER read_events_no_truncate;
ALTER TABLE audit.read_batches ENABLE ALWAYS TRIGGER read_batches_no_truncate;
ALTER TABLE audit.anchors ENABLE ALWAYS TRIGGER anchors_no_truncate;
ALTER TABLE audit.chain_heads ENABLE ALWAYS TRIGGER chain_heads_no_truncate;

-- A chain head starts at the genesis value, then moves forward one entry at a time and always
-- names an entry that exists. Rolling a head back is impossible without disabling this trigger.
CREATE FUNCTION audit.chain_heads_forward_only() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, audit AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'audit chain heads are never deleted' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.seq <> 0 OR NEW.hash <> repeat('0', 64) THEN
      RAISE EXCEPTION 'a new audit chain starts at seq 0 with the genesis hash'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.company_id <> OLD.company_id OR NEW.seq <> OLD.seq + 1
     OR NOT EXISTS (SELECT 1 FROM audit.entries e
                     WHERE e.company_id = NEW.company_id AND e.seq = NEW.seq AND e.hash = NEW.hash) THEN
    RAISE EXCEPTION 'an audit chain head only moves forward to the entry just appended'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION audit.chain_heads_forward_only() FROM PUBLIC;
CREATE TRIGGER chain_heads_forward_only BEFORE INSERT OR UPDATE OR DELETE ON audit.chain_heads
  FOR EACH ROW EXECUTE FUNCTION audit.chain_heads_forward_only();
ALTER TABLE audit.chain_heads ENABLE ALWAYS TRIGGER chain_heads_forward_only;

-- ---------------------------------------------------------------------------------------------
-- 2. Decisions lane: audit.append, hardened (same hash formula as the foundation migration)
-- ---------------------------------------------------------------------------------------------

-- Body keys: v, company_id, action are required; actor_id, actor_role, subject_type, subject_id,
-- before, after, request_id are optional (the audit module always writes all ten). Inside an
-- actor-bound transaction the entry must name that actor, or name no actor and the role 'system'.
-- The timestamp is taken after the chain lock, so `at` never decreases along a chain.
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

-- ---------------------------------------------------------------------------------------------
-- 3. Reads lane: own reads only, sealed into Merkle batches by the worker
-- ---------------------------------------------------------------------------------------------

-- The application names the company, role, subject and scope of a view; the id, the time and the
-- actor are set by the database (identity, clock_timestamp() default, policy on tema.actor_id()).
REVOKE INSERT ON audit.read_events FROM tema_app;
GRANT INSERT (company_id, actor_id, actor_role, subject_type, subject_id, scope, request_id)
  ON audit.read_events TO tema_app;
ALTER POLICY read_events_app_insert ON audit.read_events
  WITH CHECK (actor_id = (SELECT tema.actor_id())
              AND company_id = ANY ((SELECT tema.actor_company_ids())::uuid[])
              AND (actor_role IS NULL OR (SELECT tema.actor_has_role(actor_role))));

-- Codes and identifiers only: no free text can enter a read event.
ALTER TABLE audit.read_events
  ADD CONSTRAINT read_events_subject_type_code CHECK (subject_type ~ '^[a-z][a-z0-9_]{0,62}$'),
  ADD CONSTRAINT read_events_subject_id_ref CHECK (subject_id ~ '^[A-Za-z0-9._:-]{1,128}$'),
  ADD CONSTRAINT read_events_actor_role_code CHECK (actor_role IS NULL OR actor_role ~ '^[a-z][a-z0-9_]{0,62}$'),
  ADD CONSTRAINT read_events_scope_code CHECK (scope IS NULL OR scope ~ '^[a-z][a-z0-9_.:-]{0,62}$'),
  ADD CONSTRAINT read_events_request_id_ref CHECK (request_id IS NULL OR request_id ~ '^[A-Za-z0-9._:-]{1,128}$');

CREATE UNIQUE INDEX read_batches_company_first_idx ON audit.read_batches (company_id, first_id);
CREATE INDEX read_batches_company_last_idx ON audit.read_batches (company_id, last_id);

-- Companies with read events that are not yet in a batch.
CREATE FUNCTION audit.unsealed_read_companies() RETURNS TABLE (company_id uuid, pending bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, audit, tema AS $$
  SELECT c.id, p.pending
    FROM tema.companies c
   CROSS JOIN LATERAL (
     SELECT count(*) AS pending
       FROM audit.read_events e
      WHERE e.company_id = c.id
        AND e.id > coalesce((SELECT max(b.last_id) FROM audit.read_batches b WHERE b.company_id = c.id), 0)
   ) p
   WHERE p.pending > 0
   ORDER BY c.id
$$;

-- The next unsealed read events of one company, oldest first, with `at` as fixed UTC text: exactly
-- what the sealer hashes into Merkle leaves.
--
-- Identity values are handed out before commit, so a transaction still in flight may hold a lower
-- id than rows already visible; sealing past it would leave that row outside its batch for ever.
-- The SHARE lock waits for every in-flight inserting transaction and holds new inserts back until
-- the sealing transaction ends. The sealer runs in READ COMMITTED, so each statement below sees
-- every row committed before the lock was granted.
CREATE FUNCTION audit.read_events_to_seal(p_company uuid, p_limit integer)
RETURNS TABLE (id bigint, company_id uuid, at_text text, actor_id uuid, actor_role text,
               subject_type text, subject_id text, scope text, request_id text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, audit, tema AS $$
BEGIN
  IF tema.actor_id() IS NOT NULL THEN
    RAISE EXCEPTION 'read batches are sealed by the system, not on behalf of a user'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'read batches are sealed in READ COMMITTED transactions' USING ERRCODE = 'invalid_transaction_state';
  END IF;
  IF p_company IS NULL OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 1000000 THEN
    RAISE EXCEPTION 'read_events_to_seal needs a company and a limit between 1 and 1000000'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  LOCK TABLE audit.read_events IN SHARE MODE;
  RETURN QUERY
    SELECT e.id, e.company_id, to_char(e.at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
           e.actor_id, e.actor_role, e.subject_type, e.subject_id, e.scope, e.request_id
      FROM audit.read_events e
     WHERE e.company_id = p_company
       AND e.id > coalesce((SELECT max(b.last_id) FROM audit.read_batches b WHERE b.company_id = p_company), 0)
     ORDER BY e.id
     LIMIT p_limit;
END $$;

-- Seals one batch. The Merkle root is computed by the caller (leaf = SHA-256(0x00 || canonical JSON
-- of the event), node = SHA-256(0x01 || left || right), RFC 9162 §2.1.1) and re-computed by the
-- independent verifier; here the database enforces continuity: batches of a company never overlap,
-- leave no unsealed event behind them, and cover exactly `p_leaf_count` events from first to last.
CREATE FUNCTION audit.seal_read_batch(p_company uuid, p_first_id bigint, p_last_id bigint,
                                      p_leaf_count integer, p_merkle_root text)
RETURNS bigint
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, audit, tema AS $$
DECLARE
  v_prev_last  bigint;
  v_count      bigint;
  v_min        bigint;
  v_max        bigint;
  v_id         bigint;
BEGIN
  IF tema.actor_id() IS NOT NULL THEN
    RAISE EXCEPTION 'read batches are sealed by the system, not on behalf of a user'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'read batches are sealed in READ COMMITTED transactions' USING ERRCODE = 'invalid_transaction_state';
  END IF;
  IF p_company IS NULL OR p_first_id IS NULL OR p_last_id IS NULL OR p_leaf_count IS NULL OR p_merkle_root IS NULL
     OR p_first_id < 1 OR p_last_id < p_first_id OR p_leaf_count < 1
     OR p_merkle_root !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'seal_read_batch arguments are invalid' USING ERRCODE = 'invalid_parameter_value';
  END IF;

  LOCK TABLE audit.read_events IN SHARE MODE;
  -- Self-conflicting: one sealer at a time, so batch ids follow commit order.
  LOCK TABLE audit.read_batches IN SHARE ROW EXCLUSIVE MODE;

  SELECT coalesce(max(b.last_id), 0) INTO v_prev_last FROM audit.read_batches b WHERE b.company_id = p_company;
  IF p_first_id <= v_prev_last THEN
    RAISE EXCEPTION 'read batch starts at % but the company is sealed up to %', p_first_id, v_prev_last
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM audit.read_events e
              WHERE e.company_id = p_company AND e.id > v_prev_last AND e.id < p_first_id) THEN
    RAISE EXCEPTION 'read events before % are not sealed yet', p_first_id
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  SELECT count(*), min(e.id), max(e.id) INTO v_count, v_min, v_max
    FROM audit.read_events e
   WHERE e.company_id = p_company AND e.id BETWEEN p_first_id AND p_last_id;
  IF v_count <> p_leaf_count OR v_min IS DISTINCT FROM p_first_id OR v_max IS DISTINCT FROM p_last_id THEN
    RAISE EXCEPTION 'read batch % to % does not match its % events', p_first_id, p_last_id, p_leaf_count
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;

  INSERT INTO audit.read_batches (company_id, first_id, last_id, leaf_count, merkle_root)
  VALUES (p_company, p_first_id, p_last_id, p_leaf_count, p_merkle_root)
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

-- ---------------------------------------------------------------------------------------------
-- 4. Anchors (checkpoints for external witnesses)
-- ---------------------------------------------------------------------------------------------

-- Printable short code of a root hash: its first 80 bits in Crockford base32, four groups of four.
CREATE FUNCTION audit.short_code(p_root_hash text) RETURNS text
LANGUAGE plpgsql IMMUTABLE STRICT SET search_path = pg_catalog AS $$
DECLARE
  alphabet constant text := '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  v_bits   bit(80);
  v_out    text := '';
BEGIN
  IF p_root_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'root hash must be 64 lower-case hex digits' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  v_bits := ('x' || substr(p_root_hash, 1, 20))::bit(80);
  FOR i IN 0..15 LOOP
    IF i > 0 AND i % 4 = 0 THEN
      v_out := v_out || '-';
    END IF;
    v_out := v_out || substr(alphabet, substring(v_bits FROM i * 5 + 1 FOR 5)::integer + 1, 1);
  END LOOP;
  RETURN v_out;
END $$;

-- Starts a checkpoint: takes the checkpoint lock (one checkpoint at a time; readers are not blocked)
-- and returns what the new anchor must cover besides the chain heads: the latest anchor's root,
-- which the new anchor names, and the read batches no anchor has listed yet. Hashes and IDs only.
CREATE FUNCTION audit.checkpoint_inputs() RETURNS TABLE (prev_root_hash text, read_batches jsonb)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, audit AS $$
DECLARE
  v_upto  bigint;
BEGIN
  IF tema.actor_id() IS NOT NULL THEN
    RAISE EXCEPTION 'checkpoints are made by the system, not on behalf of a user'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  LOCK TABLE audit.anchors IN SHARE ROW EXCLUSIVE MODE;
  SELECT coalesce(max((x ->> 'id')::bigint), 0) INTO v_upto
    FROM audit.anchors a CROSS JOIN LATERAL jsonb_array_elements(a.body::jsonb -> 'read_batches') x;
  RETURN QUERY
    SELECT (SELECT a.root_hash FROM audit.anchors a ORDER BY a.id DESC LIMIT 1),
           coalesce((SELECT jsonb_agg(jsonb_build_object(
                               'id', r.id::text, 'company_id', r.company_id, 'first_id', r.first_id::text,
                               'last_id', r.last_id::text, 'leaf_count', r.leaf_count,
                               'merkle_root', r.merkle_root) ORDER BY r.id)
                       FROM audit.read_batches r WHERE r.id > v_upto), '[]'::jsonb);
END $$;

-- Records an anchor after the witnesses were written. The body is the canonical JSON
--   {"created_at", "heads": [{company_id, seq, hash}], "prev_root_hash", "read_batches": [...], "v": 1}
-- and root_hash = SHA-256(body). The database checks the hash, the short code, the link to the
-- previous anchor, and that every listed head and batch matches what is stored.
CREATE FUNCTION audit.record_anchor(p_body text, p_root_hash text, p_short_code text, p_witness_results jsonb)
RETURNS bigint
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, audit, tema AS $$
DECLARE
  b       jsonb;
  v_key   text;
  v_prev  text;
  v_item  jsonb;
  v_id    bigint;
BEGIN
  IF tema.actor_id() IS NOT NULL THEN
    RAISE EXCEPTION 'checkpoints are made by the system, not on behalf of a user'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_body IS NULL OR p_root_hash IS NULL OR p_short_code IS NULL OR p_witness_results IS NULL
     OR p_root_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'record_anchor arguments are invalid' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF encode(sha256(convert_to(p_body, 'UTF8')), 'hex') <> p_root_hash THEN
    RAISE EXCEPTION 'anchor root_hash is not the SHA-256 of its body' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF p_short_code <> audit.short_code(p_root_hash) THEN
    RAISE EXCEPTION 'anchor short_code does not match its root_hash' USING ERRCODE = 'invalid_parameter_value';
  END IF;

  b := p_body::jsonb;
  IF jsonb_typeof(b) <> 'object' THEN
    RAISE EXCEPTION 'anchor body must be a JSON object' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  FOR v_key IN SELECT jsonb_object_keys(b) LOOP
    IF v_key NOT IN ('v', 'created_at', 'prev_root_hash', 'heads', 'read_batches') THEN
      RAISE EXCEPTION 'anchor body has an unknown key %', v_key USING ERRCODE = 'invalid_parameter_value';
    END IF;
  END LOOP;
  IF (b -> 'v') IS DISTINCT FROM '1'::jsonb
     OR jsonb_typeof(b -> 'created_at') IS DISTINCT FROM 'string'
     OR jsonb_typeof(b -> 'prev_root_hash') NOT IN ('string', 'null')
     OR jsonb_typeof(b -> 'heads') IS DISTINCT FROM 'array'
     OR jsonb_typeof(b -> 'read_batches') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'anchor body does not have the version 1 shape' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF jsonb_typeof(p_witness_results) <> 'array' THEN
    RAISE EXCEPTION 'witness results must be an array' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_witness_results) w
              WHERE jsonb_typeof(w) <> 'object'
                 OR jsonb_typeof(w -> 'name') IS DISTINCT FROM 'string'
                 OR jsonb_typeof(w -> 'ok') IS DISTINCT FROM 'boolean') THEN
    RAISE EXCEPTION 'each witness result needs a name and ok' USING ERRCODE = 'invalid_parameter_value';
  END IF;

  LOCK TABLE audit.anchors IN SHARE ROW EXCLUSIVE MODE;
  SELECT a.root_hash INTO v_prev FROM audit.anchors a ORDER BY a.id DESC LIMIT 1;
  IF (b ->> 'prev_root_hash') IS DISTINCT FROM v_prev THEN
    RAISE EXCEPTION 'anchor does not follow the latest anchor' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  FOR v_item IN SELECT jsonb_array_elements(b -> 'heads') LOOP
    IF NOT EXISTS (SELECT 1 FROM audit.entries e
                    WHERE e.company_id = (v_item ->> 'company_id')::uuid
                      AND e.seq = (v_item ->> 'seq')::bigint
                      AND e.hash = v_item ->> 'hash') THEN
      RAISE EXCEPTION 'anchor head % does not match the stored chain', v_item
        USING ERRCODE = 'integrity_constraint_violation';
    END IF;
  END LOOP;
  FOR v_item IN SELECT jsonb_array_elements(b -> 'read_batches') LOOP
    IF NOT EXISTS (SELECT 1 FROM audit.read_batches r
                    WHERE r.id = (v_item ->> 'id')::bigint
                      AND r.company_id = (v_item ->> 'company_id')::uuid
                      AND r.first_id = (v_item ->> 'first_id')::bigint
                      AND r.last_id = (v_item ->> 'last_id')::bigint
                      AND r.leaf_count = (v_item ->> 'leaf_count')::integer
                      AND r.merkle_root = v_item ->> 'merkle_root') THEN
      RAISE EXCEPTION 'anchor read batch % does not match the stored batch', v_item ->> 'id'
        USING ERRCODE = 'integrity_constraint_violation';
    END IF;
  END LOOP;

  INSERT INTO audit.anchors (body, root_hash, short_code, witness_results)
  VALUES (p_body, p_root_hash, p_short_code, p_witness_results)
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

-- ---------------------------------------------------------------------------------------------
-- 5. Privileges: the application role (web and worker) may call these; nobody else needs them.
-- ---------------------------------------------------------------------------------------------

REVOKE ALL ON FUNCTION audit.unsealed_read_companies(), audit.read_events_to_seal(uuid, integer),
  audit.seal_read_batch(uuid, bigint, bigint, integer, text), audit.short_code(text),
  audit.checkpoint_inputs(), audit.record_anchor(text, text, text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION audit.unsealed_read_companies(), audit.read_events_to_seal(uuid, integer),
  audit.seal_read_batch(uuid, bigint, bigint, integer, text), audit.checkpoint_inputs(),
  audit.record_anchor(text, text, text, jsonb) TO tema_app;

-- migrate:down
-- forward-only: restore from backup
