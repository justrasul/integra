-- migrate:up
-- A topic's log extract (Stage 1, slice 1.4; docs/plans/stage-1.md slice 1.4 "Audit conventions",
-- §F.0.1 "Finding a topic's entries", §F.0.2 audit.log_viewed with view `log`; ADR 0007 amendment of
-- 2026-12-14).
--
-- 1. audit.topic_extract(topic, request): SECURITY DEFINER, for whoever may see the topic
--    (tema.topic_visible_to_actor: its author, or a staff reader of §B.4). It returns the entries whose
--    after ->> 'topic_id' is the topic or whose after ->> 'submission_id' is its submission, found through
--    the two expression indexes of slice 1.3. There is no company filter: the index lookup reaches every
--    chain that carries the topic's entries, that is the submission company's chain and every company
--    chain the topic has belonged to (registered to, routed or rerouted to, moved to on resubmission),
--    including moves added by later slices.
--    - actor_id is returned only to a holder of topic.read_log for the topic (auditor, protocol office,
--      top executive at the topic's company or an ancestor, level allowed; §C.2). Everyone else gets
--      actor_id null with actor_role, and the curator_id keys of before and after nulled: the author
--      never learns who decided, a curator never learns who wrote the topic (§B.4).
--    - Consent and rights-request entries (subject types consent, data_subject_request) are returned
--      only in the companies where the actor holds the protocol-office or auditor role, the same rule as
--      the RESTRICTIVE policy entries_app_read_rights.
--    - Per-chain status from the last verifier run that covered the entry's chain: an
--      audit.chain_verified entry with scope 'holding' on the holding's chain (a full run) or with scope
--      'company' on that chain (a one-company run). chain_status is 'verified' (that run was ok and the
--      entry is older than the run's entry), 'failed' (that run reported problems; the entry body names
--      kinds and counts, not chains, so a failed full run marks every chain), or 'not_verified' (no run
--      yet, or the entry is newer than the last run). chain_verified_at is that run's time.
--    - The read event is written first (audit.read_events: subject topic, scope 'log:<reach>', the
--      reach company or subtree for staff, own for the author), so a read event that cannot be written
--      returns nothing. The caller does not record another event for this read.
--    Error: TL002 the topic does not exist or is not visible to the actor.
-- 2. A partial index on audit.entries (company_id, id) WHERE action = 'audit.chain_verified', so the
--    last run per chain is found without scanning the chain. Additive (skill audit-log): no row, hash
--    or body key changes. Built inside the transaction, not CONCURRENTLY, for the reason given in
--    20261214190000_audit_topic_indexes.sql (before the pilot the table holds demo and test rows only).
--
-- Down path: restore from backup (forward-only).

CREATE INDEX audit_entries_chain_verified_idx ON audit.entries (company_id, id)
  WHERE action = 'audit.chain_verified';
COMMENT ON INDEX audit.audit_entries_chain_verified_idx IS
  'The last verifier run per chain for audit.topic_extract (slice 1.4); additive, changes no row or hash';

CREATE FUNCTION audit.topic_extract(p_topic_id uuid, p_request_id text DEFAULT NULL)
RETURNS TABLE (entry_id bigint, company_id uuid, seq bigint, at timestamptz, action text,
               entry_version integer, actor_id uuid, actor_role text, subject_type text, subject_id text,
               before jsonb, after jsonb, request_id text, hash text, chain_status text,
               chain_verified_at timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_actor       uuid := tema.actor_id();
  t             tema.topics;
  g             record;
  v_holder      boolean := false;
  v_role        text;
  v_reach       text;
  v_company     uuid;
  v_holding     uuid := tema.holding_id();
  v_rights      uuid[];
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'the topic is not visible to the actor' USING ERRCODE = 'TL002';
  END IF;
  SELECT * INTO t FROM tema.topics x WHERE x.id = p_topic_id;
  IF NOT FOUND OR NOT tema.topic_visible_to_actor(t) THEN
    RAISE EXCEPTION 'the topic is not visible to the actor' USING ERRCODE = 'TL002';
  END IF;

  -- The role the actor reads in: a topic.read_log holder first, then a staff reader, then the author.
  SELECT x.role_code, x.membership_company_id INTO g
    FROM tema.actor_topic_grants(t, 'topic.read_log') x
   ORDER BY (x.membership_company_id = t.company_id) DESC, x.role_code
   LIMIT 1;
  IF FOUND THEN
    v_holder := true;
  ELSE
    SELECT x.role_code, x.membership_company_id INTO g
      FROM tema.actor_topic_grants(t, 'topic.read') x
     ORDER BY (x.membership_company_id = t.company_id) DESC, x.role_code
     LIMIT 1;
  END IF;
  IF g.role_code IS NOT NULL THEN
    v_role := g.role_code;
    v_reach := CASE WHEN g.membership_company_id = t.company_id THEN 'company' ELSE 'subtree' END;
    v_company := t.company_id;
  ELSIF t.author_id = v_actor THEN
    v_role := 'author';
    v_reach := 'own';
    v_company := t.author_company_id;
  ELSE
    RAISE EXCEPTION 'the topic is not visible to the actor' USING ERRCODE = 'TL002';
  END IF;

  INSERT INTO audit.read_events (company_id, actor_id, actor_role, subject_type, subject_id, scope, request_id)
  VALUES (v_company, v_actor, v_role, 'topic', t.id::text, 'log:' || v_reach, p_request_id);

  v_rights := coalesce(tema.actor_role_company_ids(ARRAY['protocol_office', 'auditor']), '{}'::uuid[]);

  RETURN QUERY
    WITH hits AS (
      SELECT e.id FROM audit.entries e
       WHERE e.after ? 'topic_id' AND (e.after ->> 'topic_id') = t.id::text
      UNION
      SELECT e.id FROM audit.entries e
       WHERE e.after ? 'submission_id' AND (e.after ->> 'submission_id') = t.submission_id::text
    ), hit_rows AS (
      SELECT e.* FROM audit.entries e JOIN hits h ON h.id = e.id
       WHERE e.subject_type IS NULL
          OR e.subject_type NOT IN ('data_subject_request', 'consent')
          OR e.company_id = ANY (v_rights)
    ), chains AS (
      SELECT DISTINCT r.company_id FROM hit_rows r
    ), runs AS (
      SELECT c.company_id,
             (SELECT v.id FROM audit.entries v
               WHERE v.action = 'audit.chain_verified'
                 AND ((v.company_id = v_holding AND v.after ->> 'scope' = 'holding')
                      OR (v.company_id = c.company_id AND v.after ->> 'scope' = 'company'))
               ORDER BY v.id DESC LIMIT 1) AS run_id
        FROM chains c
    )
    SELECT r.id, r.company_id, r.seq, r.at, r.action, r.entry_version,
           CASE WHEN v_holder THEN r.actor_id END,
           r.actor_role, r.subject_type, r.subject_id,
           CASE WHEN v_holder OR r.before IS NULL OR NOT (r.before ? 'curator_id') THEN r.before
                ELSE jsonb_set(r.before, '{curator_id}', 'null'::jsonb) END,
           CASE WHEN v_holder OR r.after IS NULL OR NOT (r.after ? 'curator_id') THEN r.after
                ELSE jsonb_set(r.after, '{curator_id}', 'null'::jsonb) END,
           r.request_id, r.hash,
           CASE WHEN run.id IS NULL OR r.id > run.id THEN 'not_verified'
                WHEN (run.after ->> 'ok') = 'true' THEN 'verified'
                ELSE 'failed' END,
           run.at
      FROM hit_rows r
      JOIN runs ON runs.company_id = r.company_id
      LEFT JOIN audit.entries run ON run.id = runs.run_id
     ORDER BY r.at, r.id;
END $$;
COMMENT ON FUNCTION audit.topic_extract(uuid, text) IS
  'A topic''s entries across every chain that carries them, with per-chain verification status; actor_id only for topic.read_log holders; logged as log:<reach> first';
REVOKE ALL ON FUNCTION audit.topic_extract(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION audit.topic_extract(uuid, text) TO tema_app;

-- migrate:down
DO $$ BEGIN
  RAISE EXCEPTION 'forward-only migration: restore from backup (docs/OPERATIONS.md)';
END $$;
