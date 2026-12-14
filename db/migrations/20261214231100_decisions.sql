-- migrate:up
-- Decisions: who may see and move a topic, conflict declarations, decisions, escalations, the author's
-- result, resubmission and the human canonical text (Stage 1, slice 1.4; docs/plans/stage-1.md §B.1
-- "tema.conflict_declarations", "tema.decisions", "tema.escalations", "tema.escalation_resolutions",
-- §B.2, §B.4, §C.2, slice 1.4 and its notes from slice 1.3).
--
-- 1. tema.actor_topic_grants(topic, action): the SQL twin of the relation rules of
--    src/modules/access/policy.ts (§C.2) for the topic actions of this slice: the actor's active staff
--    memberships (second factor, active user) whose company is the topic's company or a parent, at or
--    above the topic's level, filtered per action and role (curator: routed, and the line or the
--    assigned curator; department member: routed, the line and the department; top executive deciding:
--    escalated). tema.topic_visible_to_actor(topic) is "the author, or any grant of topic.read"; it
--    replaces the predicate of topics_app_read. tests/access-rls-parity.test.ts compares both
--    encodings case by case. The assigned curator always reads the topic (`assignedCurator` joins the
--    curator's read rule, so read covers decide; dated note in the plan, slice 1.4).
--    tema.topic_rights(topic_id): the actions and roles the actor holds on a visible topic, with the
--    reach (`company`, `subtree`, `own`), for the application and the parity test.
-- 2. tema.conflict_declarations, insert-only, bound to the topic revision; the application inserts
--    them (column grants; user_id must be the actor), only while the state machine leaves the declarer a
--    decision on the topic in its position (tema.topic_decision_open: a curator not on an escalated,
--    returned or rejected topic; the top executive on an escalated one). A note is the declaration's own original text
--    (owner_type conflict_note, field body), written first in the same transaction.
-- 3. tema.decisions, insert-only, with tema.decisions_guard (§B.1). A rejection always has an active
--    reason visible to the author from the holding's or the topic company chain's dictionary, and the
--    decision's own original comment; a rework has its comment. A decision needs the decider's own
--    "no conflict" declaration on the same revision, and any conflict the decider ever declared on the
--    topic blocks every later decision of theirs (whatever later declarations say). The topic's author
--    never decides on it. assessment_seen records what the form showed (tema.is_assessment_seen).
-- 4. tema.escalations and tema.escalation_resolutions, insert-only. tema.topics.open_escalation_id
--    names the open escalation; it is kept in step with the transitions (the overlay of §B.2 stays
--    derived in stage_transitions.escalation_open as well): tema.topics_revision_has_transition, at
--    commit, refuses a topic whose open escalation does not match its last transition. Decision: the
--    column is kept, not derived on read (slice 1.3 note, "open_escalation_id").
-- 5. Moving a topic: SECURITY DEFINER functions, no UPDATE grant for tema_app. Each demands the
--    revision the caller saw (TT025) and writes the next revision with its transition:
--      tema.route_topic      route / reroute, with its tema.routing_events row (protocol office)
--      tema.decide_topic     take / rework / reject / escalate, with the decision, the escalation or
--                            its resolution (curator, top executive)
--      tema.resubmit_topic   resubmit / resubmit_reroute, with the next card version (author)
--    tema.stage_transitions_guard is replaced: a decision transition names its decision, a route its
--    routing event, a resubmission its new card version, and the resubmission's action follows the
--    company change (TT028). stage_transitions.decision_id gets its foreign key and a CHECK that only
--    decision transitions carry one.
-- 6. Resubmission (replaces TT018 and the one-version rule): tema.card_drafts_insert accepts an author
--    draft on a confirmed submission while its topic is returned; tema.topic_card_versions_insert
--    accepts a later version while the topic is returned, from a newer author draft in the topic's
--    language, one per transaction; a later version must be the topic's card version with a
--    resubmission transition of the same transaction at commit (TT024). Card originals still follow
--    TX007: written in the transaction of their version.
-- 7. tema.content_texts: CHECK content_texts_originals_only is dropped; an original is never
--    canonical (content_texts_canonical_not_original). tema.content_texts_guard is replaced:
--      decision       an original comment written before its decision, by the actor;
--      conflict_note  an original body written before its declaration, by the actor;
--      card canonical engine 'human', locale en, title or summary, for an original that is not English,
--                     by the protocol office that may route the topic or by its author; the hash is the
--                     original's (TX009).
--    At commit a comment or note must be named by its decision or declaration (TX011). Machine and
--    sample rows still wait for slice 1.6.
-- 8. Reads: tema.author_topic_decisions(topic) gives the author every decision on their topic: kind,
--    time, the decider's role code (never the person), the reason ID with its name_i18n also when the
--    reason is later hidden or deactivated, and the comment texts. tema.topic_author_ref(topic) gives
--    the staff the author's kind (`external` or `employee`) and author company ID only.
--    tema.conflict_parties(topic) gives a decider the author, the sponsor who issued the author's
--    access code and their companies, while a decision is open to them (tema.topic_decision_open), and
--    writes its read event (subject topic, scope conflict_parties:<reach>) first, in the caller's
--    transaction: no event, nothing returned.
-- 9. Row-level security. topics_app_read becomes tema.topic_visible_to_actor. The child policies of
--    slice 1.3 (content_segments_app_topic_read, topic_card_versions_app_read, stage_transitions_app_read,
--    content_texts_app_read) read EXISTS (SELECT 1 FROM tema.topics ...) and widen with it; each was
--    checked against §B.4: staff who see a topic read its card versions, texts and segments (§C.2
--    attachment.read), the author keeps seeing only author and system transitions. Decisions,
--    declarations, escalations, resolutions, routing proposals and events are read by the staff who see
--    the topic, never by its author (decider identity); the author reads decisions through
--    tema.author_topic_decisions. Comments and notes: readers of their decision or declaration, and
--    their writer. The worker has nothing on the new tables (§E.1) and no longer reads conflict notes.
--
-- Errors (SQLSTATE):
--   TT024 at commit: a later card version that is not the topic's, or without its resubmission
--   TT025 a topic function called with a revision that is not the topic's current one
--   TT026 at commit: the open escalation does not match the topic's last transition
--   TT027 a resubmission by someone other than the author, or of a topic that is not returned
--   TT028 a transition without its decision, routing event or new card version, or a resubmission
--         whose action does not follow the company change
--   TR001 the actor may not route the topic (protocol office of its company, at its level)
--   TR002 a target company that is inactive or outside the actor's protocol-office scope or level
--   TR003 a topic that is not in a position to be routed
--   TR004 a business line or department that is inactive or not of the target company
--   TR005 a curator who is not a routing candidate of the company and line at the topic's level
--   TR006 a proposal that is not a proposal of the topic
--   TR007 routing without the English title and summary written by a person
--   TK001 a decision or declaration not in the actor's own name
--   TK002 a declaration that is not the decider's for the same topic and revision
--   TK003 a conflict: declared now, declared before on the topic, or the decider is the author
--   TK004 the actor may not decide or declare on the topic in that role
--   TK005 a decision the state machine does not allow, or a declaration while it allows the declarer none
--   TK006 a rejection reason that is inactive, hidden from the author or of another company's dictionary
--   TK007 a comment that is not the decision's own original comment by the decider
--   TK008 a declaration or decision for a revision that is not the topic's current one
--   TK009 a note that is not the declaration's own original note by the declarer
--   TK010 an assessment shown that does not match the topic's assessment
--   TK011 an escalation or resolution that does not match its decisions, or a due time in the past
--   TL001 conflict parties without topic.read_parties_for_conflict on the topic, or while the state
--         machine leaves the actor no decision on it
--   TL002 a read of a topic the actor does not see
--   TL003 the author's decisions read by someone other than the topic's author
--   TS007 (wider) a card draft on a confirmed submission whose topic is not returned
--   TT016, TT018, TT021 (wider) a later card version that is not from a newer author draft, while the
--         topic is returned, in the topic's language, one per transaction
--   TX009 a canonical text other than a person's English title or summary of a non-English original,
--         or by someone who may not write it
--   TX010 a comment or note written after its decision or declaration, or without an actor
--   TX011 at commit: a comment or note that its decision or declaration does not name
--
-- Down path: restore from backup (forward-only).

-- ---------------------------------------------------------------------------------------------
-- 2. Conflict declarations
-- ---------------------------------------------------------------------------------------------

CREATE TABLE tema.conflict_declarations (
  id              uuid PRIMARY KEY DEFAULT uuidv7(),
  topic_id        uuid NOT NULL REFERENCES tema.topics (id),
  topic_revision  integer NOT NULL CHECK (topic_revision >= 1),
  user_id         uuid NOT NULL REFERENCES tema.users (id),
  has_conflict    boolean NOT NULL,
  relation        text NOT NULL CHECK (relation IN ('none', 'financial', 'family', 'employment', 'other')),
  note_text_id    uuid UNIQUE REFERENCES tema.content_texts (id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT conflict_declarations_conflict_has_relation CHECK (NOT has_conflict OR relation <> 'none')
);
CREATE INDEX conflict_declarations_topic_user_idx ON tema.conflict_declarations (topic_id, user_id);
COMMENT ON TABLE tema.conflict_declarations IS
  'Insert-only conflict-of-interest declarations of deciders, bound to the topic revision';
COMMENT ON COLUMN tema.conflict_declarations.note_text_id IS
  'Optional note: the declaration''s own original text (tema.content_texts, owner_type conflict_note, field body)';

-- ---------------------------------------------------------------------------------------------
-- 3. Decisions
-- ---------------------------------------------------------------------------------------------

-- What the decision form showed: {"score_id": uuid|null, "band": code|null, "flags": [code...],
-- "mode": "ai"|"not_ai_assessed"}, exactly these four keys.
CREATE FUNCTION tema.is_assessment_seen(v jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  item  jsonb;
BEGIN
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN
    RETURN false;
  END IF;
  IF (SELECT count(*) FROM jsonb_object_keys(v)) <> 4 OR NOT (v ?& ARRAY['score_id', 'band', 'flags', 'mode']) THEN
    RETURN false;
  END IF;
  IF NOT (jsonb_typeof(v -> 'score_id') = 'null'
          OR (jsonb_typeof(v -> 'score_id') = 'string'
              AND (v ->> 'score_id') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')) THEN
    RETURN false;
  END IF;
  IF NOT (jsonb_typeof(v -> 'band') = 'null'
          OR (jsonb_typeof(v -> 'band') = 'string' AND (v ->> 'band') ~ '^[a-z][a-z0-9_]{0,40}$')) THEN
    RETURN false;
  END IF;
  IF jsonb_typeof(v -> 'flags') <> 'array' OR jsonb_array_length(v -> 'flags') > 50 THEN
    RETURN false;
  END IF;
  FOR item IN SELECT e.value FROM jsonb_array_elements(v -> 'flags') e LOOP
    IF jsonb_typeof(item) <> 'string' OR (item #>> '{}') !~ '^[a-z][a-z0-9_.]{0,62}$' THEN
      RETURN false;
    END IF;
  END LOOP;
  RETURN jsonb_typeof(v -> 'mode') = 'string' AND (v ->> 'mode') IN ('ai', 'not_ai_assessed');
END $$;
COMMENT ON FUNCTION tema.is_assessment_seen(jsonb) IS
  'What a decision form showed: score_id (uuid or null), band (code or null), flags (codes), mode (ai, not_ai_assessed)';
-- Decisions are written only through tema.decide_topic (SECURITY DEFINER, the owner): no login role
-- needs to run the check itself.
REVOKE ALL ON FUNCTION tema.is_assessment_seen(jsonb) FROM PUBLIC;

CREATE TABLE tema.decisions (
  id                   uuid PRIMARY KEY DEFAULT uuidv7(),
  topic_id             uuid NOT NULL REFERENCES tema.topics (id),
  topic_revision       integer NOT NULL CHECK (topic_revision >= 1),
  declaration_id       uuid NOT NULL UNIQUE REFERENCES tema.conflict_declarations (id),
  decided_by           uuid NOT NULL REFERENCES tema.users (id),
  actor_role           text NOT NULL CHECK (actor_role IN ('curator', 'top_executive')),
  kind                 text NOT NULL CHECK (kind IN ('take', 'rework', 'reject', 'escalate')),
  rejection_reason_id  uuid REFERENCES tema.rejection_reasons (id),
  comment_text_id      uuid UNIQUE REFERENCES tema.content_texts (id),
  assessment_seen      jsonb NOT NULL CHECK (tema.is_assessment_seen(assessment_seen)),
  created_at           timestamptz NOT NULL DEFAULT now(),
  UNIQUE (topic_id, topic_revision),
  CONSTRAINT decisions_reject_explained CHECK (
    kind <> 'reject' OR (rejection_reason_id IS NOT NULL AND comment_text_id IS NOT NULL)),
  CONSTRAINT decisions_rework_explained CHECK (kind <> 'rework' OR comment_text_id IS NOT NULL),
  CONSTRAINT decisions_reason_for_reject_only CHECK (kind = 'reject' OR rejection_reason_id IS NULL)
);
COMMENT ON TABLE tema.decisions IS
  'Insert-only decisions of curators and top executives; a rejection always has a reason visible to the author and a comment';
COMMENT ON COLUMN tema.decisions.assessment_seen IS
  'What the decision form showed: score ID, band, flags, or mode not_ai_assessed (tema.is_assessment_seen)';

-- ---------------------------------------------------------------------------------------------
-- 4. Escalations
-- ---------------------------------------------------------------------------------------------

CREATE TABLE tema.escalations (
  id                     uuid PRIMARY KEY DEFAULT uuidv7(),
  topic_id               uuid NOT NULL REFERENCES tema.topics (id),
  raised_by_decision_id  uuid NOT NULL UNIQUE REFERENCES tema.decisions (id),
  to_role                text NOT NULL DEFAULT 'top_executive' CHECK (to_role IN ('top_executive')),
  due_at                 timestamptz,
  created_at             timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, topic_id)
);
COMMENT ON TABLE tema.escalations IS 'Insert-only escalations to the top executive, raised by a curator''s escalate decision';
COMMENT ON COLUMN tema.escalations.due_at IS
  'When the top executive should have decided, from the SLA dictionary and the work calendar; null when none applies';

CREATE TABLE tema.escalation_resolutions (
  id             uuid PRIMARY KEY DEFAULT uuidv7(),
  escalation_id  uuid NOT NULL UNIQUE REFERENCES tema.escalations (id),
  decision_id    uuid NOT NULL UNIQUE REFERENCES tema.decisions (id),
  created_at     timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE tema.escalation_resolutions IS
  'Insert-only: the top executive''s decision (take, rework, reject) that closed an escalation';

ALTER TABLE tema.topics ADD COLUMN open_escalation_id uuid;
ALTER TABLE tema.topics ADD CONSTRAINT topics_open_escalation_of_topic
  FOREIGN KEY (open_escalation_id, id) REFERENCES tema.escalations (id, topic_id);
COMMENT ON COLUMN tema.topics.open_escalation_id IS
  'The open escalation, kept in step with the transitions (checked at commit by tema.topics_revision_has_transition)';

ALTER TABLE tema.stage_transitions ADD CONSTRAINT stage_transitions_decision_fk
  FOREIGN KEY (decision_id) REFERENCES tema.decisions (id);
ALTER TABLE tema.stage_transitions ADD CONSTRAINT stage_transitions_decision_only_for_decisions
  CHECK ((action IN ('take', 'rework', 'reject', 'escalate')) = (decision_id IS NOT NULL));
COMMENT ON COLUMN tema.stage_transitions.decision_id IS 'The decision behind take, rework, reject or escalate';

-- ---------------------------------------------------------------------------------------------
-- 1. Who may do what on a topic (SQL twin of policy.ts, §C.2)
-- ---------------------------------------------------------------------------------------------

CREATE FUNCTION tema.actor_topic_grants(p_topic tema.topics, p_action text)
RETURNS TABLE (role_code text, membership_company_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  WITH RECURSIVE ancestors(id, depth) AS (
    SELECT p_topic.company_id, 0
    UNION ALL
    SELECT c.parent_id, a.depth + 1 FROM tema.companies c JOIN ancestors a ON c.id = a.id
     WHERE c.parent_id IS NOT NULL AND a.depth < 64
  ), grants AS (
    SELECT m.role_code, m.company_id, m.business_line_id, m.department_id
      FROM tema.memberships m
      JOIN tema.users u ON u.id = m.user_id AND u.status = 'active' AND u.two_factor_enabled
     WHERE m.user_id = tema.actor_id()
       AND m.role_code <> 'author'
       AND m.company_id IN (SELECT a.id FROM ancestors a)
       AND m.valid_from <= now() AND (m.valid_to IS NULL OR m.valid_to > now())
       AND p_topic.confidentiality <= m.max_confidentiality
  ), rules AS (
    SELECT g.role_code, g.company_id,
           -- curator: routed, and the membership covers the line, or the actor is the assigned curator
           (g.role_code = 'curator' AND p_topic.routed_at IS NOT NULL
            AND (g.business_line_id IS NULL OR g.business_line_id = p_topic.business_line_id
                 OR p_topic.curator_id = tema.actor_id())) AS curator_ok,
           -- department member: routed, the line, and the membership's department
           (g.role_code = 'department_member' AND p_topic.routed_at IS NOT NULL
            AND (g.business_line_id IS NULL OR g.business_line_id = p_topic.business_line_id)
            AND g.department_id = p_topic.department_id) AS department_ok
      FROM grants g
  )
  SELECT DISTINCT r.role_code, r.company_id
    FROM rules r
   WHERE CASE
     WHEN p_action IN ('topic.read', 'attachment.read') THEN
       r.role_code IN ('protocol_office', 'top_executive', 'auditor') OR r.curator_ok OR coalesce(r.department_ok, false)
     WHEN p_action = 'topic.read_author_identity' THEN r.role_code IN ('protocol_office', 'auditor')
     WHEN p_action = 'topic.read_log' THEN r.role_code IN ('auditor', 'protocol_office', 'top_executive')
     WHEN p_action IN ('topic.route', 'topic.write_canonical') THEN r.role_code = 'protocol_office'
     WHEN p_action IN ('topic.decide', 'topic.declare_conflict', 'topic.read_parties_for_conflict') THEN
       r.curator_ok OR (r.role_code = 'top_executive' AND p_topic.open_escalation_id IS NOT NULL)
     WHEN p_action = 'topic.escalate' THEN r.curator_ok
     ELSE false
   END
$$;
COMMENT ON FUNCTION tema.actor_topic_grants(tema.topics, text) IS
  'The actor''s staff roles (and their membership companies) that allow a topic action: the SQL twin of policy.ts §C.2';
REVOKE ALL ON FUNCTION tema.actor_topic_grants(tema.topics, text) FROM PUBLIC;

CREATE FUNCTION tema.topic_visible_to_actor(p_topic tema.topics) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT tema.actor_id() IS NOT NULL
     AND (p_topic.author_id = tema.actor_id()
          OR EXISTS (SELECT 1 FROM tema.actor_topic_grants(p_topic, 'topic.read')))
$$;
COMMENT ON FUNCTION tema.topic_visible_to_actor(tema.topics) IS
  'Whether the actor sees the topic (§B.4): its author, or a staff role allowed topic.read';
REVOKE ALL ON FUNCTION tema.topic_visible_to_actor(tema.topics) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tema.topic_visible_to_actor(tema.topics) TO tema_app;

CREATE FUNCTION tema.topic_rights(p_topic_id uuid)
RETURNS TABLE (action text, role_code text, reach text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  t  tema.topics;
  a  text;
BEGIN
  SELECT * INTO t FROM tema.topics x WHERE x.id = p_topic_id;
  IF NOT FOUND OR NOT tema.topic_visible_to_actor(t) THEN
    RETURN;
  END IF;
  IF t.author_id = tema.actor_id() THEN
    RETURN QUERY
      SELECT x.a, 'author'::text, 'own'::text
        FROM unnest(ARRAY['topic.read', 'attachment.read', 'topic.write_canonical']
                    || CASE WHEN t.state = 'returned' THEN ARRAY['topic.resubmit'] ELSE ARRAY[]::text[] END) x(a);
  END IF;
  FOREACH a IN ARRAY ARRAY['topic.read', 'attachment.read', 'topic.read_author_identity', 'topic.read_parties_for_conflict',
                           'topic.read_log', 'topic.route', 'topic.write_canonical', 'topic.declare_conflict',
                           'topic.decide', 'topic.escalate'] LOOP
    RETURN QUERY
      SELECT a, g.role_code, CASE WHEN g.membership_company_id = t.company_id THEN 'company' ELSE 'subtree' END
        FROM tema.actor_topic_grants(t, a) g;
  END LOOP;
END $$;
COMMENT ON FUNCTION tema.topic_rights(uuid) IS
  'The topic actions the actor holds on a visible topic, per role, with the reach (company, subtree, own); nothing otherwise';
REVOKE ALL ON FUNCTION tema.topic_rights(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tema.topic_rights(uuid) TO tema_app;

-- Whether the state machine leaves the role a decision on the topic in its position (take, rework,
-- reject or escalate): the conflict step and its parties exist only while one is open (§C.2
-- "exactly the topics on which the actor may decide"). The relations of actor_topic_grants say who;
-- this says when.
CREATE FUNCTION tema.topic_decision_open(p_topic tema.topics, p_role text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1
      FROM tema.stages st, unnest(ARRAY['take', 'rework', 'reject', 'escalate']) k(kind)
     WHERE st.id = p_topic.stage_id
       AND tema.topic_transition_allowed(k.kind, st.code, p_topic.state, p_topic.open_escalation_id IS NOT NULL,
                                         p_role) IS NOT NULL)
$$;
COMMENT ON FUNCTION tema.topic_decision_open(tema.topics, text) IS
  'Whether the state machine leaves the role a decision (take, rework, reject, escalate) on the topic in its position';
REVOKE ALL ON FUNCTION tema.topic_decision_open(tema.topics, text) FROM PUBLIC;

-- ---------------------------------------------------------------------------------------------
-- 2, 3, 4. Guards
-- ---------------------------------------------------------------------------------------------

CREATE FUNCTION tema.conflict_declarations_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor  uuid := tema.actor_id();
  t        tema.topics;
BEGIN
  IF v_actor IS NULL OR NEW.user_id IS DISTINCT FROM v_actor THEN
    RAISE EXCEPTION 'a declaration is made in the actor''s own name' USING ERRCODE = 'TK001';
  END IF;
  SELECT * INTO t FROM tema.topics WHERE id = NEW.topic_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'the topic does not exist' USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF NEW.topic_revision IS DISTINCT FROM t.revision THEN
    RAISE EXCEPTION 'a declaration is for the topic''s current revision (%)', t.revision USING ERRCODE = 'TK008';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM tema.actor_topic_grants(t, 'topic.declare_conflict')) THEN
    RAISE EXCEPTION 'the actor may not decide on this topic' USING ERRCODE = 'TK004';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM tema.actor_topic_grants(t, 'topic.declare_conflict') g
                  WHERE tema.topic_decision_open(t, g.role_code)) THEN
    RAISE EXCEPTION 'no decision is open to the actor on this topic in its position' USING ERRCODE = 'TK005';
  END IF;
  IF NEW.note_text_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM tema.content_texts x
        WHERE x.id = NEW.note_text_id AND x.owner_type = 'conflict_note' AND x.owner_id = NEW.id
          AND x.field = 'body' AND x.is_original AND x.created_by = v_actor) THEN
    RAISE EXCEPTION 'a note is the declaration''s own original note' USING ERRCODE = 'TK009';
  END IF;
  NEW.created_at := now();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION tema.conflict_declarations_guard() FROM PUBLIC;
CREATE TRIGGER conflict_declarations_guard BEFORE INSERT ON tema.conflict_declarations
  FOR EACH ROW EXECUTE FUNCTION tema.conflict_declarations_guard();
CREATE TRIGGER conflict_declarations_insert_only BEFORE UPDATE OR DELETE ON tema.conflict_declarations
  FOR EACH ROW EXECUTE FUNCTION tema.reject_change();
CREATE TRIGGER conflict_declarations_no_truncate BEFORE TRUNCATE ON tema.conflict_declarations
  FOR EACH STATEMENT EXECUTE FUNCTION tema.reject_change();
ALTER TABLE tema.conflict_declarations ENABLE ALWAYS TRIGGER conflict_declarations_guard;
ALTER TABLE tema.conflict_declarations ENABLE ALWAYS TRIGGER conflict_declarations_insert_only;
ALTER TABLE tema.conflict_declarations ENABLE ALWAYS TRIGGER conflict_declarations_no_truncate;

CREATE FUNCTION tema.decisions_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor  uuid := tema.actor_id();
  t        tema.topics;
  dcl      tema.conflict_declarations;
  v_stage  text;
  v_mode   text;
BEGIN
  IF v_actor IS NULL OR NEW.decided_by IS DISTINCT FROM v_actor THEN
    RAISE EXCEPTION 'a decision is made in the actor''s own name' USING ERRCODE = 'TK001';
  END IF;
  SELECT * INTO t FROM tema.topics WHERE id = NEW.topic_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'the topic does not exist' USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF NEW.topic_revision IS DISTINCT FROM t.revision THEN
    RAISE EXCEPTION 'a decision is made on the topic''s current revision (%)', t.revision USING ERRCODE = 'TK008';
  END IF;
  SELECT * INTO dcl FROM tema.conflict_declarations WHERE id = NEW.declaration_id;
  IF NOT FOUND OR dcl.user_id <> NEW.decided_by OR dcl.topic_id <> NEW.topic_id
     OR dcl.topic_revision <> NEW.topic_revision THEN
    RAISE EXCEPTION 'a decision needs the decider''s own declaration on the same topic and revision'
      USING ERRCODE = 'TK002';
  END IF;
  IF dcl.has_conflict OR t.author_id = NEW.decided_by
     OR EXISTS (SELECT 1 FROM tema.conflict_declarations x
                 WHERE x.topic_id = NEW.topic_id AND x.user_id = NEW.decided_by AND x.has_conflict) THEN
    RAISE EXCEPTION 'the decider has a conflict on this topic; the protocol office reroutes it' USING ERRCODE = 'TK003';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM tema.actor_topic_grants(t, CASE WHEN NEW.kind = 'escalate' THEN 'topic.escalate'
                                                                ELSE 'topic.decide' END) g
                  WHERE g.role_code = NEW.actor_role) THEN
    RAISE EXCEPTION 'the actor may not decide on this topic as %', NEW.actor_role USING ERRCODE = 'TK004';
  END IF;
  SELECT st.code INTO v_stage FROM tema.stages st WHERE st.id = t.stage_id;
  IF tema.topic_transition_allowed(NEW.kind, v_stage, t.state, t.open_escalation_id IS NOT NULL, NEW.actor_role) IS NULL THEN
    RAISE EXCEPTION 'decision % from %/% is not allowed for %', NEW.kind, v_stage, t.state, NEW.actor_role
      USING ERRCODE = 'TK005';
  END IF;
  IF NEW.kind = 'reject' AND NOT EXISTS (
       WITH RECURSIVE chain(id, depth) AS (
         SELECT t.company_id, 0
         UNION ALL
         SELECT c.parent_id, ch.depth + 1 FROM tema.companies c JOIN chain ch ON c.id = ch.id
          WHERE c.parent_id IS NOT NULL AND ch.depth < 64)
       SELECT 1 FROM tema.rejection_reasons x
        WHERE x.id = NEW.rejection_reason_id AND x.active AND x.visible_to_author
          AND (x.company_id IS NULL OR x.company_id IN (SELECT ch.id FROM chain ch))) THEN
    RAISE EXCEPTION 'a rejection reason is active, visible to the author and of the topic''s companies'
      USING ERRCODE = 'TK006';
  END IF;
  IF NEW.comment_text_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM tema.content_texts x
        WHERE x.id = NEW.comment_text_id AND x.owner_type = 'decision' AND x.owner_id = NEW.id
          AND x.field = 'comment' AND x.is_original AND x.created_by = NEW.decided_by) THEN
    RAISE EXCEPTION 'a comment is the decision''s own original comment by the decider' USING ERRCODE = 'TK007';
  END IF;
  v_mode := NEW.assessment_seen ->> 'mode';
  IF v_mode IS DISTINCT FROM t.assessment_mode
     OR (v_mode = 'not_ai_assessed'
         AND (jsonb_typeof(NEW.assessment_seen -> 'score_id') <> 'null' OR jsonb_typeof(NEW.assessment_seen -> 'band') <> 'null'))
     OR (v_mode = 'ai' AND jsonb_typeof(NEW.assessment_seen -> 'score_id') = 'null') THEN
    RAISE EXCEPTION 'the assessment shown is the topic''s assessment' USING ERRCODE = 'TK010';
  END IF;
  NEW.created_at := now();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION tema.decisions_guard() FROM PUBLIC;
CREATE TRIGGER decisions_guard BEFORE INSERT ON tema.decisions
  FOR EACH ROW EXECUTE FUNCTION tema.decisions_guard();
CREATE TRIGGER decisions_insert_only BEFORE UPDATE OR DELETE ON tema.decisions
  FOR EACH ROW EXECUTE FUNCTION tema.reject_change();
CREATE TRIGGER decisions_no_truncate BEFORE TRUNCATE ON tema.decisions
  FOR EACH STATEMENT EXECUTE FUNCTION tema.reject_change();
ALTER TABLE tema.decisions ENABLE ALWAYS TRIGGER decisions_guard;
ALTER TABLE tema.decisions ENABLE ALWAYS TRIGGER decisions_insert_only;
ALTER TABLE tema.decisions ENABLE ALWAYS TRIGGER decisions_no_truncate;

CREATE FUNCTION tema.escalations_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM tema.decisions d
                  WHERE d.id = NEW.raised_by_decision_id AND d.topic_id = NEW.topic_id AND d.kind = 'escalate') THEN
    RAISE EXCEPTION 'an escalation is raised by an escalate decision on the same topic' USING ERRCODE = 'TK011';
  END IF;
  IF NEW.due_at IS NOT NULL AND NEW.due_at <= now() THEN
    RAISE EXCEPTION 'an escalation is due in the future' USING ERRCODE = 'TK011';
  END IF;
  NEW.created_at := now();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION tema.escalations_guard() FROM PUBLIC;
CREATE TRIGGER escalations_guard BEFORE INSERT ON tema.escalations
  FOR EACH ROW EXECUTE FUNCTION tema.escalations_guard();
CREATE TRIGGER escalations_insert_only BEFORE UPDATE OR DELETE ON tema.escalations
  FOR EACH ROW EXECUTE FUNCTION tema.reject_change();
CREATE TRIGGER escalations_no_truncate BEFORE TRUNCATE ON tema.escalations
  FOR EACH STATEMENT EXECUTE FUNCTION tema.reject_change();
ALTER TABLE tema.escalations ENABLE ALWAYS TRIGGER escalations_guard;
ALTER TABLE tema.escalations ENABLE ALWAYS TRIGGER escalations_insert_only;
ALTER TABLE tema.escalations ENABLE ALWAYS TRIGGER escalations_no_truncate;

CREATE FUNCTION tema.escalation_resolutions_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM tema.escalations e
                   JOIN tema.decisions raised ON raised.id = e.raised_by_decision_id
                   JOIN tema.decisions d ON d.id = NEW.decision_id
                  WHERE e.id = NEW.escalation_id AND d.topic_id = e.topic_id AND d.actor_role = 'top_executive'
                    AND d.kind IN ('take', 'rework', 'reject') AND d.topic_revision > raised.topic_revision) THEN
    RAISE EXCEPTION 'an escalation is resolved by a later top-executive decision on the same topic' USING ERRCODE = 'TK011';
  END IF;
  NEW.created_at := now();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION tema.escalation_resolutions_guard() FROM PUBLIC;
CREATE TRIGGER escalation_resolutions_guard BEFORE INSERT ON tema.escalation_resolutions
  FOR EACH ROW EXECUTE FUNCTION tema.escalation_resolutions_guard();
CREATE TRIGGER escalation_resolutions_insert_only BEFORE UPDATE OR DELETE ON tema.escalation_resolutions
  FOR EACH ROW EXECUTE FUNCTION tema.reject_change();
CREATE TRIGGER escalation_resolutions_no_truncate BEFORE TRUNCATE ON tema.escalation_resolutions
  FOR EACH STATEMENT EXECUTE FUNCTION tema.reject_change();
ALTER TABLE tema.escalation_resolutions ENABLE ALWAYS TRIGGER escalation_resolutions_guard;
ALTER TABLE tema.escalation_resolutions ENABLE ALWAYS TRIGGER escalation_resolutions_insert_only;
ALTER TABLE tema.escalation_resolutions ENABLE ALWAYS TRIGGER escalation_resolutions_no_truncate;

-- ---------------------------------------------------------------------------------------------
-- 5. Transitions name what caused them; the open escalation follows them
-- ---------------------------------------------------------------------------------------------

-- As 20261214170000_topics.sql, plus the record each transition needs (TT028).
CREATE OR REPLACE FUNCTION tema.stage_transitions_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  t          tema.topics;
  prev       tema.stage_transitions;
  v_actor    uuid := tema.actor_id();
  v_from     text;
  v_to       text;
  cur        tema.topic_card_versions;
  v_cur_xmin xid;
  before_v   tema.topic_card_versions;
  v_rerouted boolean;
BEGIN
  SELECT * INTO t FROM tema.topics WHERE id = NEW.topic_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'the topic does not exist' USING ERRCODE = 'foreign_key_violation';
  END IF;
  -- session_user: inside this SECURITY DEFINER function current_user is its owner.
  IF session_user = 'tema_worker' AND NEW.action NOT IN ('assess', 'reassess') THEN
    RAISE EXCEPTION 'the worker records assess and reassess only' USING ERRCODE = 'TT011';
  END IF;
  IF NEW.revision IS DISTINCT FROM t.revision THEN
    RAISE EXCEPTION 'a transition records the topic''s current revision (%)', t.revision USING ERRCODE = 'TT012';
  END IF;
  IF NEW.revision = 1 THEN
    NEW.from_stage_id := NULL;
    NEW.from_state := NULL;
    NEW.escalation_open := false;
  ELSE
    SELECT * INTO prev FROM tema.stage_transitions p WHERE p.topic_id = NEW.topic_id AND p.revision = NEW.revision - 1;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'revision % of the topic has no transition', NEW.revision - 1 USING ERRCODE = 'TT009';
    END IF;
    NEW.from_stage_id := prev.to_stage_id;
    NEW.from_state := prev.to_state;
    NEW.escalation_open := tema.topic_transition_escalated_after(prev.action, prev.escalation_open);
    SELECT st.code INTO v_from FROM tema.stages st WHERE st.id = prev.to_stage_id;
  END IF;
  v_to := tema.topic_transition_allowed(NEW.action, v_from, NEW.from_state, NEW.escalation_open, NEW.actor_role);
  IF v_to IS NULL THEN
    RAISE EXCEPTION 'transition % from %/% is not allowed for %', NEW.action, coalesce(v_from, '-'),
      coalesce(NEW.from_state, '-'), NEW.actor_role USING ERRCODE = 'TT010';
  END IF;
  SELECT st.id INTO NEW.to_stage_id FROM tema.stages st WHERE st.code = v_to AND st.system;
  IF NEW.to_stage_id IS NULL THEN
    RAISE EXCEPTION 'the system stage % does not exist', v_to USING ERRCODE = 'TT005';
  END IF;
  NEW.to_state := tema.topic_transition_to_state(NEW.action);
  IF NEW.actor_role = 'author' THEN
    IF v_actor IS NULL OR NEW.actor_id IS DISTINCT FROM v_actor OR v_actor <> t.author_id THEN
      RAISE EXCEPTION 'an author transition is the topic''s author''s own' USING ERRCODE = 'TT011';
    END IF;
  ELSIF NEW.actor_role <> 'system' THEN
    IF v_actor IS NULL OR NEW.actor_id IS DISTINCT FROM v_actor
       OR NOT (t.company_id = ANY (tema.actor_role_company_ids(ARRAY[NEW.actor_role]))) THEN
      RAISE EXCEPTION 'the actor does not hold role % for the topic''s company', NEW.actor_role USING ERRCODE = 'TT011';
    END IF;
  END IF;
  IF t.stage_id <> NEW.to_stage_id OR t.state <> NEW.to_state THEN
    RAISE EXCEPTION 'the topic row does not show the transition' USING ERRCODE = 'TT013';
  END IF;
  IF NEW.action = 'assess' AND t.assessment_mode = 'pending' THEN
    RAISE EXCEPTION 'an assess transition ends the pending assessment' USING ERRCODE = 'TT014';
  END IF;
  -- Slice 1.4: what caused the transition.
  IF NEW.action IN ('take', 'rework', 'reject', 'escalate') THEN
    IF NOT EXISTS (SELECT 1 FROM tema.decisions d
                    WHERE d.id = NEW.decision_id AND d.topic_id = NEW.topic_id AND d.topic_revision = NEW.revision - 1
                      AND d.kind = NEW.action AND d.actor_role = NEW.actor_role AND d.decided_by = NEW.actor_id) THEN
      RAISE EXCEPTION 'a % transition names its decision on the previous revision', NEW.action USING ERRCODE = 'TT028';
    END IF;
  ELSIF NEW.decision_id IS NOT NULL THEN
    RAISE EXCEPTION 'only a decision transition names a decision' USING ERRCODE = 'TT028';
  END IF;
  IF NEW.action IN ('route', 'reroute')
     AND NOT EXISTS (SELECT 1 FROM tema.routing_events r
                      WHERE r.topic_id = NEW.topic_id AND r.topic_revision = NEW.revision AND r.decided_by = NEW.actor_id) THEN
    RAISE EXCEPTION 'a % transition has its routing event', NEW.action USING ERRCODE = 'TT028';
  END IF;
  IF NEW.action IN ('resubmit', 'resubmit_reroute') THEN
    SELECT * INTO cur FROM tema.topic_card_versions v WHERE v.id = t.card_version_id;
    SELECT v.xmin INTO v_cur_xmin FROM tema.topic_card_versions v WHERE v.id = t.card_version_id;
    SELECT * INTO before_v FROM tema.topic_card_versions v WHERE v.topic_id = t.id AND v.version = cur.version - 1;
    IF cur.version IS NULL OR cur.version < 2 OR before_v.id IS NULL
       OR v_cur_xmin IS DISTINCT FROM pg_current_xact_id()::xid THEN
      RAISE EXCEPTION 'a resubmission has the new card version of its transaction' USING ERRCODE = 'TT028';
    END IF;
    v_rerouted := (cur.fields ->> 'proposed_company_id') IS DISTINCT FROM (before_v.fields ->> 'proposed_company_id');
    IF v_rerouted <> (NEW.action = 'resubmit_reroute')
       OR (v_rerouted AND (t.routed_at IS NOT NULL OR t.curator_id IS NOT NULL OR t.business_line_id IS NOT NULL
                           OR t.department_id IS NOT NULL
                           OR t.company_id <> coalesce((cur.fields ->> 'proposed_company_id')::uuid, tema.holding_id()))) THEN
      RAISE EXCEPTION 'a resubmission is rerouted exactly when the proposed company changed' USING ERRCODE = 'TT028';
    END IF;
  END IF;
  NEW.created_at := now();
  RETURN NEW;
END $$;

-- As 20261214170000_topics.sql, plus the open escalation (TT026).
CREATE OR REPLACE FUNCTION tema.topics_revision_has_transition() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  t  tema.topics;
  s  tema.stage_transitions;
BEGIN
  SELECT * INTO t FROM tema.topics WHERE id = NEW.id;
  SELECT * INTO s FROM tema.stage_transitions x
   WHERE x.topic_id = t.id AND x.revision = t.revision AND x.to_stage_id = t.stage_id AND x.to_state = t.state;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'topic revision % has no stage transition', t.revision USING ERRCODE = 'TT008';
  END IF;
  IF (t.open_escalation_id IS NOT NULL) <> tema.topic_transition_escalated_after(s.action, s.escalation_open)
     OR (t.open_escalation_id IS NOT NULL
         AND EXISTS (SELECT 1 FROM tema.escalation_resolutions r WHERE r.escalation_id = t.open_escalation_id))
     OR (s.action = 'escalate'
         AND NOT EXISTS (SELECT 1 FROM tema.escalations e
                          WHERE e.id = t.open_escalation_id AND e.raised_by_decision_id = s.decision_id))
     OR (s.action IN ('take', 'rework', 'reject') AND s.escalation_open
         AND NOT EXISTS (SELECT 1 FROM tema.escalation_resolutions r WHERE r.decision_id = s.decision_id)) THEN
    RAISE EXCEPTION 'the open escalation of topic revision % does not match its transition', t.revision
      USING ERRCODE = 'TT026';
  END IF;
  RETURN NULL;
END $$;

-- ---------------------------------------------------------------------------------------------
-- 6. Resubmission: a new draft, the next card version
-- ---------------------------------------------------------------------------------------------

-- As 20261214210000_intake_step_guards.sql, plus an author draft on a confirmed submission whose topic
-- is returned for rework.
CREATE OR REPLACE FUNCTION tema.card_drafts_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_author  uuid;
  v_state   text;
  v_next    integer;
BEGIN
  SELECT s.author_id, s.state INTO v_author, v_state FROM tema.submissions s WHERE s.id = NEW.submission_id FOR UPDATE;
  IF NOT FOUND OR v_state IN ('abandoned', 'failed')
     OR (v_state = 'confirmed'
         AND NOT (NEW.origin = 'author'
                  AND EXISTS (SELECT 1 FROM tema.topics t WHERE t.submission_id = NEW.submission_id AND t.state = 'returned'))) THEN
    RAISE EXCEPTION 'a card draft is added to an open submission, or by the author to a topic returned for rework'
      USING ERRCODE = 'TS007';
  END IF;
  IF NOT tema.author_consent_live(v_author) THEN
    RAISE EXCEPTION 'the author''s personal-data consent at the current wording is not live' USING ERRCODE = 'TS003';
  END IF;
  SELECT coalesce(max(d.revision), 0) + 1 INTO v_next FROM tema.card_drafts d WHERE d.submission_id = NEW.submission_id;
  IF NEW.revision IS DISTINCT FROM v_next THEN
    RAISE EXCEPTION 'a card draft is the next revision (%)', v_next USING ERRCODE = 'TS009';
  END IF;
  IF NEW.origin = 'ai' THEN
    -- tema.llm_calls arrives with slice 1.6, which replaces this function.
    RAISE EXCEPTION 'an ai draft is not accepted yet' USING ERRCODE = 'TS009';
  ELSIF NEW.origin = 'author' THEN
    IF tema.actor_id() IS DISTINCT FROM v_author THEN
      RAISE EXCEPTION 'an author draft is written by the author' USING ERRCODE = 'TS001';
    END IF;
    NEW.created_by := v_author;
  ELSE
    NEW.created_by := NULL;
  END IF;
  IF EXISTS (SELECT 1
               FROM jsonb_each(NEW.field_sources) f, jsonb_array_elements_text(f.value) e(segment_id)
              WHERE NOT EXISTS (SELECT 1 FROM tema.content_segments g
                                 WHERE g.id = e.segment_id::uuid AND g.submission_id = NEW.submission_id)) THEN
    RAISE EXCEPTION 'a field source is a segment of the same submission' USING ERRCODE = 'TS008';
  END IF;
  NEW.created_at := now();
  RETURN NEW;
END $$;

-- As 20261214220000_topic_registration_guards.sql, plus later versions while the topic is returned.
CREATE OR REPLACE FUNCTION tema.topic_card_versions_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  t            tema.topics;
  d            tema.card_drafts;
  prev         tema.topic_card_versions;
  v_prev_xmin  xid;
BEGIN
  SELECT * INTO t FROM tema.topics WHERE id = NEW.topic_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'the topic does not exist' USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF tema.actor_id() IS DISTINCT FROM t.author_id THEN
    RAISE EXCEPTION 'a card version is written by the topic''s author' USING ERRCODE = 'TT015';
  END IF;
  SELECT * INTO prev FROM tema.topic_card_versions v WHERE v.topic_id = NEW.topic_id ORDER BY v.version DESC LIMIT 1;
  IF prev.id IS NOT NULL THEN
    IF t.state <> 'returned' THEN
      RAISE EXCEPTION 'a later card version is written while the topic is returned for rework' USING ERRCODE = 'TT018';
    END IF;
    SELECT v.xmin INTO v_prev_xmin FROM tema.topic_card_versions v WHERE v.id = prev.id;
    IF v_prev_xmin = pg_current_xact_id()::xid THEN
      RAISE EXCEPTION 'a later card version is written in its own transaction' USING ERRCODE = 'TT018';
    END IF;
  END IF;
  SELECT * INTO d FROM tema.card_drafts x WHERE x.submission_id = t.submission_id ORDER BY x.revision DESC LIMIT 1;
  IF NOT FOUND OR d.id IS DISTINCT FROM NEW.card_draft_id THEN
    RAISE EXCEPTION 'a card version comes from the latest draft of the topic''s submission' USING ERRCODE = 'TT016';
  END IF;
  IF prev.id IS NOT NULL THEN
    IF d.origin <> 'author'
       OR d.revision <= (SELECT cd.revision FROM tema.card_drafts cd WHERE cd.id = prev.card_draft_id) THEN
      RAISE EXCEPTION 'a later card version comes from a newer draft of the author' USING ERRCODE = 'TT016';
    END IF;
    IF d.language IS DISTINCT FROM t.original_language THEN
      RAISE EXCEPTION 'a later card version keeps the topic''s language' USING ERRCODE = 'TT021';
    END IF;
  END IF;
  IF NEW.fields IS DISTINCT FROM
     (d.fields - ARRAY['title', 'summary', 'counterparty', 'ask', 'timeline_text', 'author_brings']) THEN
    RAISE EXCEPTION 'a card version carries the structured fields of its draft' USING ERRCODE = 'TT016';
  END IF;
  IF jsonb_typeof(NEW.fields -> 'confidentiality') = 'number'
     AND (NEW.fields ->> 'confidentiality')::smallint <> t.confidentiality THEN
    RAISE EXCEPTION 'a card version keeps the topic''s level' USING ERRCODE = 'TT016';
  END IF;
  NEW.version := coalesce(prev.version, 0) + 1;
  NEW.created_by := t.author_id;
  NEW.created_at := now();
  RETURN NEW;
END $$;

-- At commit: a later card version is the topic's card version, resubmitted in the same transaction.
CREATE FUNCTION tema.topic_card_versions_resubmitted() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM tema.topics t
                   JOIN tema.stage_transitions s ON s.topic_id = t.id
                  WHERE t.id = NEW.topic_id AND t.card_version_id = NEW.id
                    AND s.action IN ('resubmit', 'resubmit_reroute') AND s.xmin = pg_current_xact_id()::xid) THEN
    RAISE EXCEPTION 'a later card version is committed with its resubmission' USING ERRCODE = 'TT024';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION tema.topic_card_versions_resubmitted() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER topic_card_versions_resubmitted AFTER INSERT ON tema.topic_card_versions
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.version > 1)
  EXECUTE FUNCTION tema.topic_card_versions_resubmitted();
ALTER TABLE tema.topic_card_versions ENABLE ALWAYS TRIGGER topic_card_versions_resubmitted;

-- ---------------------------------------------------------------------------------------------
-- 7. Content texts: decision comments, conflict notes, human canonical English
-- ---------------------------------------------------------------------------------------------

ALTER TABLE tema.content_texts DROP CONSTRAINT content_texts_originals_only;
ALTER TABLE tema.content_texts ADD CONSTRAINT content_texts_canonical_not_original
  CHECK (NOT (is_original AND is_canonical));

-- As 20261214220000_topic_registration_guards.sql, plus the owners decision and conflict_note and the
-- human canonical card text.
CREATE OR REPLACE FUNCTION tema.content_texts_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor   uuid := tema.actor_id();
  r         tema.data_subject_requests;
  t         tema.topics;
  o         tema.content_texts;
  v_topic   uuid;
  v_xmin    xid;
  v_draft   jsonb;
BEGIN
  IF NEW.owner_type = 'segment' AND NEW.is_original THEN
    RAISE EXCEPTION 'a segment is its own original; its texts are translations' USING ERRCODE = 'TX001';
  END IF;
  IF NEW.engine IN ('machine', 'sample') THEN
    -- tema.llm_calls (slice 1.6) does not exist yet.
    RAISE EXCEPTION 'engine % is not accepted yet', NEW.engine USING ERRCODE = 'TX002';
  END IF;
  IF NEW.engine = 'human' AND NOT (NEW.owner_type = 'card' AND NEW.is_canonical) THEN
    -- Human translations other than the canonical English card text arrive with slice 1.14.
    RAISE EXCEPTION 'a human text other than the canonical English card text is not accepted yet' USING ERRCODE = 'TX002';
  END IF;
  IF NEW.owner_type = 'card' THEN
    IF NEW.field NOT IN ('title', 'summary', 'ask', 'counterparty', 'author_brings', 'timeline') THEN
      RAISE EXCEPTION 'a card has no field %', NEW.field USING ERRCODE = 'TX003';
    END IF;
    SELECT v.topic_id, v.xmin, cd.fields INTO v_topic, v_xmin, v_draft
      FROM tema.topic_card_versions v
      JOIN tema.card_drafts cd ON cd.id = v.card_draft_id
     WHERE v.id = NEW.owner_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'the card version does not exist' USING ERRCODE = 'TX003';
    END IF;
    SELECT * INTO t FROM tema.topics WHERE id = v_topic;
    IF NEW.is_original THEN
      IF v_actor IS NULL OR v_actor <> t.author_id THEN
        RAISE EXCEPTION 'the original card text is the topic''s author''s' USING ERRCODE = 'TX004';
      END IF;
      IF NEW.locale <> t.original_language THEN
        RAISE EXCEPTION 'the original card text is in the topic''s original language' USING ERRCODE = 'TX005';
      END IF;
      IF v_xmin IS DISTINCT FROM pg_current_xact_id()::xid
         OR NEW.text IS DISTINCT FROM
            v_draft ->> (CASE NEW.field WHEN 'timeline' THEN 'timeline_text' ELSE NEW.field END) THEN
        RAISE EXCEPTION 'an original card text is the confirmed draft''s, written with its card version' USING ERRCODE = 'TX007';
      END IF;
    ELSE
      -- A person's canonical English title or summary of a card written in another language.
      IF NOT NEW.is_canonical OR NEW.engine <> 'human' OR NEW.field NOT IN ('title', 'summary') THEN
        RAISE EXCEPTION 'a canonical card text is a person''s English title or summary' USING ERRCODE = 'TX009';
      END IF;
      SELECT * INTO o FROM tema.content_texts x
       WHERE x.owner_type = 'card' AND x.owner_id = NEW.owner_id AND x.field = NEW.field AND x.is_original;
      IF NOT FOUND OR lower(split_part(o.locale, '-', 1)) = 'en' THEN
        RAISE EXCEPTION 'a canonical English text is written for an original in another language' USING ERRCODE = 'TX009';
      END IF;
      IF v_actor IS NULL
         OR NOT (v_actor = t.author_id OR EXISTS (SELECT 1 FROM tema.actor_topic_grants(t, 'topic.write_canonical'))) THEN
        RAISE EXCEPTION 'a canonical card text is written by the topic''s author or its protocol office' USING ERRCODE = 'TX004';
      END IF;
      NEW.source_sha256 := o.source_sha256;
      NEW.created_by := v_actor;
    END IF;
  ELSIF NEW.owner_type IN ('decision', 'conflict_note') THEN
    IF NOT NEW.is_original THEN
      -- Translations of comments and notes arrive with slices 1.6 and 1.14.
      RAISE EXCEPTION 'a % text other than its original is not accepted yet', NEW.owner_type USING ERRCODE = 'TX002';
    END IF;
    IF NEW.field <> (CASE NEW.owner_type WHEN 'decision' THEN 'comment' ELSE 'body' END) THEN
      RAISE EXCEPTION 'a % has no field %', NEW.owner_type, NEW.field USING ERRCODE = 'TX003';
    END IF;
    IF v_actor IS NULL THEN
      RAISE EXCEPTION 'a comment or note is written by a person' USING ERRCODE = 'TX010';
    END IF;
    IF (NEW.owner_type = 'decision' AND EXISTS (SELECT 1 FROM tema.decisions d WHERE d.id = NEW.owner_id))
       OR (NEW.owner_type = 'conflict_note'
           AND EXISTS (SELECT 1 FROM tema.conflict_declarations c WHERE c.id = NEW.owner_id)) THEN
      RAISE EXCEPTION 'a comment or note is written before its decision or declaration' USING ERRCODE = 'TX010';
    END IF;
  ELSIF NEW.owner_type = 'dsr_response' THEN
    IF NEW.field <> 'body' THEN
      RAISE EXCEPTION 'a reply has the field body only' USING ERRCODE = 'TX003';
    END IF;
    SELECT * INTO r FROM tema.data_subject_requests WHERE id = NEW.owner_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'the request does not exist' USING ERRCODE = 'TX003';
    END IF;
    IF v_actor IS NULL OR v_actor = r.user_id
       OR NOT (r.company_id = ANY (tema.actor_role_company_ids(ARRAY['protocol_office']))) THEN
      RAISE EXCEPTION 'a reply is written by the protocol office in the request''s scope' USING ERRCODE = 'TX004';
    END IF;
    IF r.status <> 'open' THEN
      RAISE EXCEPTION 'a reply is written while the request is open' USING ERRCODE = 'TX006';
    END IF;
  END IF;
  IF NEW.is_original THEN
    NEW.source_sha256 := encode(sha256(convert_to(NEW.text, 'UTF8')), 'hex');
    NEW.created_by := v_actor;
  END IF;
  NEW.created_at := now();
  RETURN NEW;
END $$;

-- At commit: a comment or note is named by its decision or declaration.
CREATE FUNCTION tema.content_texts_owner_named() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF (NEW.owner_type = 'decision'
      AND NOT EXISTS (SELECT 1 FROM tema.decisions d WHERE d.id = NEW.owner_id AND d.comment_text_id = NEW.id))
     OR (NEW.owner_type = 'conflict_note'
         AND NOT EXISTS (SELECT 1 FROM tema.conflict_declarations c WHERE c.id = NEW.owner_id AND c.note_text_id = NEW.id)) THEN
    RAISE EXCEPTION 'a comment or note is committed with the decision or declaration that names it' USING ERRCODE = 'TX011';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION tema.content_texts_owner_named() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER content_texts_owner_named AFTER INSERT ON tema.content_texts
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (NEW.owner_type IN ('decision', 'conflict_note') AND NEW.is_original)
  EXECUTE FUNCTION tema.content_texts_owner_named();
ALTER TABLE tema.content_texts ENABLE ALWAYS TRIGGER content_texts_owner_named;

-- ---------------------------------------------------------------------------------------------
-- 5. Moving a topic
-- ---------------------------------------------------------------------------------------------

-- Route (scored, unrouted) or reroute (with the curator, not escalated) to a company, line, department
-- and curator, as the protocol office; with an optional system proposal. Writes the next revision, its
-- routing event and its transition; the caller appends topic.routed or topic.rerouted.
CREATE FUNCTION tema.route_topic(p_topic_id uuid, p_expected_revision integer, p_company_id uuid,
                                 p_business_line_id uuid, p_department_id uuid, p_curator_id uuid,
                                 p_proposal_id uuid)
RETURNS TABLE (routing_event_id uuid, action text, revision integer, followed_proposal boolean,
               from_stage text, to_stage text, before_company_id uuid, before_business_line_id uuid,
               before_department_id uuid, before_curator_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_actor     uuid := tema.actor_id();
  t           tema.topics;
  v_stage     text;
  v_action    text;
  v_event     uuid := uuidv7();
  v_need      boolean;
  v_followed  boolean;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'routing needs an actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO t FROM tema.topics x WHERE x.id = p_topic_id FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM tema.actor_topic_grants(t, 'topic.route')) THEN
    RAISE EXCEPTION 'the actor may not route this topic' USING ERRCODE = 'TR001';
  END IF;
  IF p_expected_revision IS DISTINCT FROM t.revision THEN
    RAISE EXCEPTION 'the topic has changed (revision %)', t.revision USING ERRCODE = 'TT025';
  END IF;
  SELECT st.code INTO v_stage FROM tema.stages st WHERE st.id = t.stage_id;
  v_action := CASE WHEN v_stage = 'scored' AND t.routed_at IS NULL THEN 'route'
                   WHEN v_stage = 'with_curator' THEN 'reroute' END;
  IF v_action IS NULL OR t.state <> 'active' OR t.open_escalation_id IS NOT NULL THEN
    RAISE EXCEPTION 'the topic is not in a position to be routed (%/%)', v_stage, t.state USING ERRCODE = 'TR003';
  END IF;
  IF p_company_id IS NULL
     OR NOT EXISTS (SELECT 1 FROM tema.companies c WHERE c.id = p_company_id AND c.active)
     OR NOT (p_company_id = ANY (tema.actor_role_company_ids(ARRAY['protocol_office'])))
     OR tema.actor_role_max_level(p_company_id, ARRAY['protocol_office']) < t.confidentiality THEN
    RAISE EXCEPTION 'the target company is inactive or outside the actor''s scope' USING ERRCODE = 'TR002';
  END IF;
  IF (p_business_line_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM tema.business_lines b
                       WHERE b.id = p_business_line_id AND b.company_id = p_company_id AND b.active))
     OR (p_department_id IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM tema.departments d
                          WHERE d.id = p_department_id AND d.company_id = p_company_id AND d.active)) THEN
    RAISE EXCEPTION 'the line and department are active ones of the target company' USING ERRCODE = 'TR004';
  END IF;
  IF p_curator_id IS NOT NULL
     AND NOT tema.routing_curator_ok(p_curator_id, p_company_id, p_business_line_id, t.confidentiality) THEN
    RAISE EXCEPTION 'the curator is not a routing candidate of the company and line' USING ERRCODE = 'TR005';
  END IF;
  IF p_proposal_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM tema.routing_proposals p WHERE p.id = p_proposal_id AND p.topic_id = t.id) THEN
    RAISE EXCEPTION 'the proposal is not a proposal of this topic' USING ERRCODE = 'TR006';
  END IF;
  -- The English title and summary written by a person, while languages.requireHumanCanonicalSummary is
  -- on (its safe default) and the card is not in English (AC11 while machine translation is off).
  IF lower(split_part(t.original_language, '-', 1)) <> 'en' THEN
    SELECT tema.setting(s.content, 'languages.requireHumanCanonicalSummary') = 'true'::jsonb INTO v_need
      FROM tema.effective_settings(CASE WHEN p_company_id = tema.holding_id() THEN NULL ELSE p_company_id END) s;
    IF coalesce(v_need, true) AND EXISTS (
         SELECT 1 FROM tema.content_texts o
          WHERE o.owner_type = 'card' AND o.owner_id = t.card_version_id AND o.field IN ('title', 'summary')
            AND o.is_original
            AND NOT EXISTS (SELECT 1 FROM tema.content_texts c
                             WHERE c.owner_type = 'card' AND c.owner_id = o.owner_id AND c.field = o.field
                               AND c.is_canonical AND c.engine = 'human' AND c.source_sha256 = o.source_sha256)) THEN
      RAISE EXCEPTION 'routing needs the English title and summary written by a person' USING ERRCODE = 'TR007';
    END IF;
  END IF;
  UPDATE tema.topics x
     SET company_id = p_company_id, business_line_id = p_business_line_id, department_id = p_department_id,
         curator_id = p_curator_id, routed_at = now(), revision = t.revision + 1,
         stage_id = (SELECT st.id FROM tema.stages st WHERE st.code = 'with_curator' AND st.system)
   WHERE x.id = t.id;
  INSERT INTO tema.routing_events (id, topic_id, topic_revision, proposal_id, company_id, business_line_id,
                                   department_id, curator_id, decided_by)
  VALUES (v_event, t.id, t.revision + 1, p_proposal_id, p_company_id, p_business_line_id, p_department_id,
          p_curator_id, v_actor)
  RETURNING followed_proposal INTO v_followed;
  INSERT INTO tema.stage_transitions (topic_id, revision, action, actor_id, actor_role)
  VALUES (t.id, t.revision + 1, v_action, v_actor, 'protocol_office');
  RETURN QUERY SELECT v_event, v_action, t.revision + 1, v_followed, v_stage, 'with_curator'::text,
                      t.company_id, t.business_line_id, t.department_id, t.curator_id;
END $$;
COMMENT ON FUNCTION tema.route_topic(uuid, integer, uuid, uuid, uuid, uuid, uuid) IS
  'Route or reroute a topic as the protocol office: the next revision, its routing event and transition';
REVOKE ALL ON FUNCTION tema.route_topic(uuid, integer, uuid, uuid, uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tema.route_topic(uuid, integer, uuid, uuid, uuid, uuid, uuid) TO tema_app;

-- Take, rework, reject or escalate, as a curator or (on an escalated topic) the top executive. The
-- caller creates the decision ID, writes the comment text with that owner ID and the declaration first,
-- in the same transaction; the guard of tema.decisions decides. Writes the decision, the escalation or
-- its resolution, the next revision and its transition; the caller appends the audit entries.
CREATE FUNCTION tema.decide_topic(p_topic_id uuid, p_expected_revision integer, p_decision_id uuid,
                                  p_declaration_id uuid, p_kind text, p_actor_role text,
                                  p_rejection_reason_id uuid, p_comment_text_id uuid, p_assessment_seen jsonb,
                                  p_escalation_due_at timestamptz)
RETURNS TABLE (decision_id uuid, escalation_id uuid, resolved_escalation_id uuid, revision integer,
               from_stage text, from_state text, to_stage text, to_state text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_actor     uuid := tema.actor_id();
  t           tema.topics;
  v_from      text;
  v_to        text;
  v_state     text;
  v_open      uuid;
  v_raised    uuid;
  v_resolved  uuid;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'a decision needs an actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_decision_id IS NULL THEN
    RAISE EXCEPTION 'the caller creates the decision ID first' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  SELECT * INTO t FROM tema.topics x WHERE x.id = p_topic_id FOR UPDATE;
  IF NOT FOUND OR NOT tema.topic_visible_to_actor(t) THEN
    RAISE EXCEPTION 'the actor may not decide on this topic' USING ERRCODE = 'TK004';
  END IF;
  IF p_expected_revision IS DISTINCT FROM t.revision THEN
    RAISE EXCEPTION 'the topic has changed (revision %)', t.revision USING ERRCODE = 'TT025';
  END IF;
  SELECT st.code INTO v_from FROM tema.stages st WHERE st.id = t.stage_id;
  INSERT INTO tema.decisions (id, topic_id, topic_revision, declaration_id, decided_by, actor_role, kind,
                              rejection_reason_id, comment_text_id, assessment_seen)
  VALUES (p_decision_id, t.id, t.revision, p_declaration_id, v_actor, p_actor_role, p_kind, p_rejection_reason_id,
          p_comment_text_id, p_assessment_seen);
  v_to := tema.topic_transition_allowed(p_kind, v_from, t.state, t.open_escalation_id IS NOT NULL, p_actor_role);
  v_state := tema.topic_transition_to_state(p_kind);
  v_open := t.open_escalation_id;
  IF p_kind = 'escalate' THEN
    v_raised := uuidv7();
    INSERT INTO tema.escalations (id, topic_id, raised_by_decision_id, to_role, due_at)
    VALUES (v_raised, t.id, p_decision_id, 'top_executive', p_escalation_due_at);
    v_open := v_raised;
  ELSIF t.open_escalation_id IS NOT NULL THEN
    INSERT INTO tema.escalation_resolutions (escalation_id, decision_id) VALUES (t.open_escalation_id, p_decision_id);
    v_resolved := t.open_escalation_id;
    v_open := NULL;
  END IF;
  UPDATE tema.topics x
     SET stage_id = (SELECT st.id FROM tema.stages st WHERE st.code = v_to AND st.system),
         state = v_state, open_escalation_id = v_open, revision = t.revision + 1
   WHERE x.id = t.id;
  INSERT INTO tema.stage_transitions (topic_id, revision, action, actor_id, actor_role, decision_id)
  VALUES (t.id, t.revision + 1, p_kind, v_actor, p_actor_role, p_decision_id);
  RETURN QUERY SELECT p_decision_id, v_raised, v_resolved, t.revision + 1, v_from, t.state, v_to, v_state;
END $$;
COMMENT ON FUNCTION tema.decide_topic(uuid, integer, uuid, uuid, text, text, uuid, uuid, jsonb, timestamptz) IS
  'Take, rework, reject or escalate a topic: the decision, escalation or resolution, the next revision and its transition';
REVOKE ALL ON FUNCTION tema.decide_topic(uuid, integer, uuid, uuid, text, text, uuid, uuid, jsonb, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tema.decide_topic(uuid, integer, uuid, uuid, text, text, uuid, uuid, jsonb, timestamptz)
  TO tema_app;

-- Resubmit a topic returned for rework, as its author, from the submission's latest author draft
-- (written before this call). A changed proposed company sends the topic back to the routing queue
-- (resubmit_reroute: stage scored, the proposed company or the holding, no line, department, curator
-- or routing time); otherwise it returns to the same stage and curator (resubmit). The caller then
-- writes the new version's card texts (TX007: same transaction), appends topic.resubmitted on the
-- submission company's chain, and asks for a new assessment.
CREATE FUNCTION tema.resubmit_topic(p_topic_id uuid, p_expected_revision integer, p_card_version_id uuid)
RETURNS TABLE (card_version_id uuid, version integer, action text, rerouting_required boolean, revision integer,
               company_id uuid, from_stage text, from_state text, to_stage text, to_state text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_actor     uuid := tema.actor_id();
  t           tema.topics;
  d           tema.card_drafts;
  prev        tema.topic_card_versions;
  v_cv        uuid := coalesce(p_card_version_id, uuidv7());
  v_version   integer;
  v_reroute   boolean;
  v_company   uuid;
  v_action    text;
  v_from      text;
  v_to        text;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'a resubmission needs an actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO t FROM tema.topics x WHERE x.id = p_topic_id FOR UPDATE;
  IF NOT FOUND OR t.author_id <> v_actor OR t.state <> 'returned' THEN
    RAISE EXCEPTION 'the author resubmits a topic returned for rework' USING ERRCODE = 'TT027';
  END IF;
  IF p_expected_revision IS DISTINCT FROM t.revision THEN
    RAISE EXCEPTION 'the topic has changed (revision %)', t.revision USING ERRCODE = 'TT025';
  END IF;
  IF NOT tema.author_consent_live(v_actor) THEN
    RAISE EXCEPTION 'the author''s personal-data consent at the current wording is not live' USING ERRCODE = 'TT019';
  END IF;
  SELECT * INTO prev FROM tema.topic_card_versions v WHERE v.id = t.card_version_id;
  SELECT * INTO d FROM tema.card_drafts x WHERE x.submission_id = t.submission_id ORDER BY x.revision DESC LIMIT 1;
  INSERT INTO tema.topic_card_versions (id, topic_id, card_draft_id, fields)
  VALUES (v_cv, t.id, d.id, d.fields - ARRAY['title', 'summary', 'counterparty', 'ask', 'timeline_text', 'author_brings'])
  RETURNING version INTO v_version;
  v_reroute := (d.fields ->> 'proposed_company_id') IS DISTINCT FROM (prev.fields ->> 'proposed_company_id');
  v_action := CASE WHEN v_reroute THEN 'resubmit_reroute' ELSE 'resubmit' END;
  SELECT st.code INTO v_from FROM tema.stages st WHERE st.id = t.stage_id;
  v_to := tema.topic_transition_allowed(v_action, v_from, t.state, t.open_escalation_id IS NOT NULL, 'author');
  IF v_reroute THEN
    v_company := coalesce((d.fields ->> 'proposed_company_id')::uuid, tema.holding_id());
    IF NOT EXISTS (SELECT 1 FROM tema.companies c WHERE c.id = v_company AND c.active) THEN
      RAISE EXCEPTION 'the proposed company is inactive' USING ERRCODE = 'TT004';
    END IF;
    UPDATE tema.topics x
       SET card_version_id = v_cv, state = 'active', company_id = v_company, business_line_id = NULL,
           department_id = NULL, curator_id = NULL, routed_at = NULL, revision = t.revision + 1,
           stage_id = (SELECT st.id FROM tema.stages st WHERE st.code = v_to AND st.system)
     WHERE x.id = t.id;
  ELSE
    v_company := t.company_id;
    UPDATE tema.topics x
       SET card_version_id = v_cv, state = 'active', revision = t.revision + 1,
           stage_id = (SELECT st.id FROM tema.stages st WHERE st.code = v_to AND st.system)
     WHERE x.id = t.id;
  END IF;
  INSERT INTO tema.stage_transitions (topic_id, revision, action, actor_id, actor_role)
  VALUES (t.id, t.revision + 1, v_action, v_actor, 'author');
  RETURN QUERY SELECT v_cv, v_version, v_action, v_reroute, t.revision + 1, v_company, v_from, t.state, v_to,
                      'active'::text;
END $$;
COMMENT ON FUNCTION tema.resubmit_topic(uuid, integer, uuid) IS
  'Resubmit a returned topic as its author: the next card version from the latest draft, the next revision and its transition';
REVOKE ALL ON FUNCTION tema.resubmit_topic(uuid, integer, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tema.resubmit_topic(uuid, integer, uuid) TO tema_app;

-- ---------------------------------------------------------------------------------------------
-- 8. Reads
-- ---------------------------------------------------------------------------------------------

-- The author's result: every decision on their own topic, never the decider.
CREATE FUNCTION tema.author_topic_decisions(p_topic_id uuid)
RETURNS TABLE (decision_id uuid, topic_revision integer, kind text, actor_role text, decided_at timestamptz,
               reason_id uuid, reason_name_i18n jsonb, comment_texts jsonb)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
BEGIN
  IF tema.actor_id() IS NULL
     OR NOT EXISTS (SELECT 1 FROM tema.topics t WHERE t.id = p_topic_id AND t.author_id = tema.actor_id()) THEN
    RAISE EXCEPTION 'a topic''s decisions are read here by its author' USING ERRCODE = 'TL003';
  END IF;
  RETURN QUERY
  SELECT d.id, d.topic_revision, d.kind, d.actor_role, d.created_at, d.rejection_reason_id, rr.name_i18n,
         coalesce((SELECT jsonb_agg(jsonb_build_object('text_id', x.id, 'locale', x.locale, 'text', x.text,
                                                       'engine', x.engine, 'is_original', x.is_original)
                                    ORDER BY x.is_original DESC, x.locale, x.id)
                     FROM tema.content_texts x
                    WHERE x.owner_type = 'decision' AND x.owner_id = d.id AND x.field = 'comment'),
                  '[]'::jsonb)
    FROM tema.decisions d
    LEFT JOIN tema.rejection_reasons rr ON rr.id = d.rejection_reason_id
   WHERE d.topic_id = p_topic_id
   ORDER BY d.topic_revision;
END $$;
COMMENT ON FUNCTION tema.author_topic_decisions(uuid) IS
  'The author''s own topic: each decision''s kind, time, decider role code, reason (ID and name_i18n, whatever its state) and comment texts';
REVOKE ALL ON FUNCTION tema.author_topic_decisions(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tema.author_topic_decisions(uuid) TO tema_app;

-- The author on the topic view: their kind (external or employee) and author company, never who.
CREATE FUNCTION tema.topic_author_ref(p_topic_id uuid)
RETURNS TABLE (role_code text, company_id uuid)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  t  tema.topics;
BEGIN
  SELECT * INTO t FROM tema.topics x WHERE x.id = p_topic_id;
  IF NOT FOUND OR NOT tema.topic_visible_to_actor(t) THEN
    RAISE EXCEPTION 'the topic is not visible to the actor' USING ERRCODE = 'TL002';
  END IF;
  RETURN QUERY SELECT u.kind, t.author_company_id FROM tema.users u WHERE u.id = t.author_id;
END $$;
COMMENT ON FUNCTION tema.topic_author_ref(uuid) IS
  'The topic''s author as a role code (users.kind: external, employee) and the author company ID; no identity';
REVOKE ALL ON FUNCTION tema.topic_author_ref(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tema.topic_author_ref(uuid) TO tema_app;

-- The parties at the conflict-declaration step: the author and the sponsor who issued the author's
-- access code (for the author company first), with their companies. Only for a decider of the topic;
-- the read event is written first, so a failed event returns nothing.
CREATE FUNCTION tema.conflict_parties(p_topic_id uuid, p_request_id text DEFAULT NULL)
RETURNS TABLE (party text, user_id uuid, display_name text, company_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_actor    uuid := tema.actor_id();
  t          tema.topics;
  g          record;
  v_sponsor  uuid;
  v_company  uuid;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'the parties are read with an actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO t FROM tema.topics x WHERE x.id = p_topic_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'the actor may not see the parties of this topic' USING ERRCODE = 'TL001';
  END IF;
  SELECT x.role_code, x.membership_company_id INTO g
    FROM tema.actor_topic_grants(t, 'topic.read_parties_for_conflict') x
   WHERE tema.topic_decision_open(t, x.role_code)
   ORDER BY (x.membership_company_id = t.company_id) DESC, x.role_code
   LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'the actor may not see the parties of this topic' USING ERRCODE = 'TL001';
  END IF;
  INSERT INTO audit.read_events (company_id, actor_id, actor_role, subject_type, subject_id, scope, request_id)
  VALUES (t.company_id, v_actor, g.role_code, 'topic', t.id::text,
          'conflict_parties:' || CASE WHEN g.membership_company_id = t.company_id THEN 'company' ELSE 'subtree' END,
          p_request_id);
  SELECT ac.issued_by, ac.company_id INTO v_sponsor, v_company
    FROM tema.access_code_redemptions r
    JOIN tema.access_codes ac ON ac.id = r.access_code_id
   WHERE r.user_id = t.author_id
   ORDER BY (r.company_id = t.author_company_id) DESC, r.redeemed_at, r.id
   LIMIT 1;
  IF v_sponsor IS NULL THEN
    SELECT u.sponsor_id INTO v_sponsor FROM tema.users u WHERE u.id = t.author_id;
    v_company := NULL;
  END IF;
  RETURN QUERY
    SELECT 'author'::text, u.id, u.display_name, t.author_company_id FROM tema.users u WHERE u.id = t.author_id
    UNION ALL
    SELECT 'sponsor'::text, u.id, u.display_name, v_company FROM tema.users u WHERE u.id = v_sponsor;
END $$;
COMMENT ON FUNCTION tema.conflict_parties(uuid, text) IS
  'For a decider of the topic: the author and the sponsor with their companies; logged as conflict_parties:<reach> first';
REVOKE ALL ON FUNCTION tema.conflict_parties(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tema.conflict_parties(uuid, text) TO tema_app;

-- ---------------------------------------------------------------------------------------------
-- 9. Row-level security and grants
-- ---------------------------------------------------------------------------------------------

ALTER POLICY topics_app_read ON tema.topics USING (tema.topic_visible_to_actor(topics));

ALTER TABLE tema.conflict_declarations ENABLE ROW LEVEL SECURITY;
CREATE POLICY conflict_declarations_app_read ON tema.conflict_declarations FOR SELECT TO tema_app
  USING (EXISTS (SELECT 1 FROM tema.topics t
                  WHERE t.id = conflict_declarations.topic_id AND t.author_id <> (SELECT tema.actor_id())));
CREATE POLICY conflict_declarations_app_insert ON tema.conflict_declarations FOR INSERT TO tema_app
  WITH CHECK (user_id = (SELECT tema.actor_id()));
GRANT SELECT ON tema.conflict_declarations TO tema_app;
GRANT INSERT (id, topic_id, topic_revision, user_id, has_conflict, relation, note_text_id)
  ON tema.conflict_declarations TO tema_app;

ALTER TABLE tema.decisions ENABLE ROW LEVEL SECURITY;
CREATE POLICY decisions_app_read ON tema.decisions FOR SELECT TO tema_app
  USING (EXISTS (SELECT 1 FROM tema.topics t
                  WHERE t.id = decisions.topic_id AND t.author_id <> (SELECT tema.actor_id())));
GRANT SELECT ON tema.decisions TO tema_app;

ALTER TABLE tema.escalations ENABLE ROW LEVEL SECURITY;
CREATE POLICY escalations_app_read ON tema.escalations FOR SELECT TO tema_app
  USING (EXISTS (SELECT 1 FROM tema.topics t
                  WHERE t.id = escalations.topic_id AND t.author_id <> (SELECT tema.actor_id())));
GRANT SELECT ON tema.escalations TO tema_app;

ALTER TABLE tema.escalation_resolutions ENABLE ROW LEVEL SECURITY;
CREATE POLICY escalation_resolutions_app_read ON tema.escalation_resolutions FOR SELECT TO tema_app
  USING (EXISTS (SELECT 1 FROM tema.escalations e WHERE e.id = escalation_resolutions.escalation_id));
GRANT SELECT ON tema.escalation_resolutions TO tema_app;

-- Comments and notes: whoever reads their decision or declaration, and their writer (who reads the
-- row back before the decision exists).
ALTER POLICY content_texts_app_read ON tema.content_texts
  USING ((owner_type = 'card'
          AND EXISTS (SELECT 1 FROM tema.topic_card_versions v WHERE v.id = content_texts.owner_id))
      OR (owner_type = 'dsr_response'
          AND EXISTS (SELECT 1 FROM tema.data_subject_requests r
                       WHERE r.id = content_texts.owner_id
                         AND (r.user_id IS DISTINCT FROM (SELECT tema.actor_id())
                              OR (r.response_text_id = content_texts.id
                                  AND r.status IN ('answered', 'refused')))))
      OR (owner_type = 'decision'
          AND (EXISTS (SELECT 1 FROM tema.decisions d WHERE d.id = content_texts.owner_id)
               OR created_by = (SELECT tema.actor_id())))
      OR (owner_type = 'conflict_note'
          AND (EXISTS (SELECT 1 FROM tema.conflict_declarations c WHERE c.id = content_texts.owner_id)
               OR created_by = (SELECT tema.actor_id()))));
ALTER POLICY content_texts_app_insert ON tema.content_texts
  WITH CHECK (created_by = (SELECT tema.actor_id())
              AND ((is_original AND owner_type IN ('card', 'dsr_response', 'decision', 'conflict_note'))
                   OR (NOT is_original AND is_canonical AND engine = 'human' AND owner_type = 'card')));
GRANT INSERT (is_canonical) ON tema.content_texts TO tema_app;
-- The worker translates content, never a person's conflict note (§E.1: no decisions or identities).
ALTER POLICY content_texts_worker_read ON tema.content_texts
  USING (owner_type NOT IN ('dsr_response', 'conflict_note'));

-- migrate:down
DO $$ BEGIN
  RAISE EXCEPTION 'forward-only migration: restore from backup (docs/OPERATIONS.md)';
END $$;
