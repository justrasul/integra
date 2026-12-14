-- migrate:up
-- The topic's log extract without the author's identity or the deciders' declarations where they do not
-- belong (Stage 1, slice 1.4 review fixes; docs/plans/stage-1.md slice 1.4 "Audit conventions" and
-- "Review fixes", §B.4, §C.2 "Topic log extract"; ADR 0007 amendment of 2026-12-14).
--
-- audit.topic_extract(topic, request) is replaced (same signature, grants and read event). Two changes:
-- 1. actor_id of an entry whose actor is the topic's author is returned only to a caller who also holds
--    topic.read_author_identity for the topic (protocol office, auditor; §C.2). The top executive holds
--    topic.read_log but not topic.read_author_identity: before, it got the author's ID from the extract
--    and could resolve it, outside the logged conflict step. Every other entry keeps the rule of
--    20261214231200 (actor_id for topic.read_log holders only; curator_id keys nulled for the others).
-- 2. A caller who reads as the topic's author (reach own) gets no conflict.declared entry: a decider's
--    declaration (whether they declared a conflict and the relation, such as family) is staff-side
--    information that row-level security already hides from the author (conflict_declarations_app_read);
--    before, the extract returned it.
--
-- Error (SQLSTATE): TL002 the topic does not exist or is not visible to the actor (unchanged).
--
-- Down path: restore from backup (forward-only).

CREATE OR REPLACE FUNCTION audit.topic_extract(p_topic_id uuid, p_request_id text DEFAULT NULL)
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
  v_identity    boolean := false;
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
    v_identity := EXISTS (SELECT 1 FROM tema.actor_topic_grants(t, 'topic.read_author_identity'));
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
       WHERE (e.subject_type IS NULL
              OR e.subject_type NOT IN ('data_subject_request', 'consent')
              OR e.company_id = ANY (v_rights))
         AND (v_role IS DISTINCT FROM 'author' OR e.action <> 'conflict.declared')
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
           CASE WHEN v_holder AND (v_identity OR r.actor_id IS DISTINCT FROM t.author_id) THEN r.actor_id END,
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
  'A topic''s entries across every chain that carries them, with per-chain verification status; actor_id only for topic.read_log holders, the author''s only with topic.read_author_identity; no conflict.declared for the author; logged as log:<reach> first';

-- migrate:down
DO $$ BEGIN
  RAISE EXCEPTION 'forward-only migration: restore from backup (docs/OPERATIONS.md)';
END $$;
