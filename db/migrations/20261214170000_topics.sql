-- migrate:up
-- Topics: the topic ID, the topic row, its card versions and its stage transitions (Stage 1, slice 1.3;
-- docs/plans/stage-1.md §B.1 "Topic", §B.2, §B.3, §B.4, §E.1).
--
-- 1. System stages. tema.stages gets `system`, true for the nine stage codes the state machine names
--    (new, scored, with_curator, department_review, decision, in_progress, deal, money_received,
--    closed). It is a generated column of the code, so no row is rewritten and a stage created later
--    with one of these codes is a system stage at once (stages are created by the protocol office or
--    the seed, not by migrations). tema.stages_system_guard: a system stage is never deleted or
--    deactivated, and keeps its code and its terminal flag; names and sort order stay editable.
--    tema.dictionary_revision_matches_row compares whole rows (to_jsonb), so it covers the new column
--    without a change.
-- 2. The topic ID T-YYYY-NNNNNN (§B.3): the year is the calendar year in the settings time zone
--    (timeZone of the holding-wide settings in force, read through tema.setting) at registration; the
--    number comes from tema.next_topic_number, one counter per year in tema.topic_counters, incremented
--    in the registering transaction, so a rollback leaves no gap. Six digits zero-padded, more without
--    a format change.
-- 3. tema.topics, the mutable current state. Registration (insert) is the author's, on their own
--    confirmed submission; the database sets the ID, the author and companies, the level, stage `new`,
--    state `active`, revision 1 and assessment `pending`. Every later change is the next revision and
--    needs its stage transition: tema.topics_revision_has_transition, deferred to commit, refuses a
--    revision without one. A submission confirmed without its topic is refused at commit too.
-- 4. tema.stage_transitions, insert-only. The state machine of §B.2 is tema.topic_transition_allowed,
--    the same table as src/modules/pipeline/state-machine.ts (tests/pipeline-state-parity.test.ts).
--    The guard derives the from-position from the previous transition and the to-position from the
--    machine, checks who acts, and checks that the topic row shows the result.
-- 5. tema.topic_card_versions, insert-only: the structured fields of the confirmed card; its free text
--    is in tema.content_texts (20261214180000).
-- 6. Row-level security: the author reads their own topics; the protocol office reads topics of its
--    companies up to its level, unrouted ones included. The other staff roles, tema.topic_visible_to_actor
--    and the author's decision view come with slice 1.4 (dated note in the plan): until then a curator,
--    a department member or a top executive reads no topic. Child tables delegate to the topic's
--    visibility. The worker gets the lines of §E.1.
-- 7. tema.data_subject_requests.subject_topic_id (FK topics), nullable, no grant to the worker; a
--    request names a topic of its own requester only.
-- 8. tema.intake_choices(): active companies with their names, and the levels the actor may submit at
--    from each of their author companies, without a table grant.
--
-- Errors (SQLSTATE):
--   TT001 the settings in force have no time zone
--   TT002 a topic for a submission that is not confirmed
--   TT003 the actor is not the submission's author
--   TT004 the proposed company is inactive
--   TT005 the system stage needed does not exist or is inactive
--   TT006 a topic change that is not the next revision, touches a fixed column, or a delete
--   TT007 the assessment mode returns to pending
--   TT008 at commit: a topic revision without its stage transition
--   TT009 a transition whose previous revision has no transition
--   TT010 a transition the state machine does not allow
--   TT011 a transition by someone who may not make it
--   TT012 a transition that is not the topic's current revision
--   TT013 a transition the topic row does not show
--   TT014 an assess transition while the assessment is still pending
--   TT015 a card version not written by the topic's author
--   TT016 a card version whose draft or level does not belong to the topic
--   TT017 at commit: a confirmed submission without its topic
--   TT020 a change a system stage does not allow
--   TD006 a rights request naming a topic of someone else
--
-- Down path: restore from backup (forward-only).

-- ---------------------------------------------------------------------------------------------
-- 1. System stages
-- ---------------------------------------------------------------------------------------------

ALTER TABLE tema.stages ADD COLUMN system boolean NOT NULL GENERATED ALWAYS AS (
  code IN ('new', 'scored', 'with_curator', 'department_review', 'decision', 'in_progress', 'deal',
           'money_received', 'closed')) STORED;
COMMENT ON COLUMN tema.stages.system IS
  'A stage the state machine names (docs/plans/stage-1.md §B.2): never deactivated, code and terminal flag fixed';

CREATE FUNCTION tema.stages_system_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NOT OLD.system THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  IF TG_OP = 'DELETE' OR NEW.code <> OLD.code OR NOT NEW.active OR NEW.is_terminal <> OLD.is_terminal THEN
    RAISE EXCEPTION 'system stage % keeps its code and terminal flag and stays active', OLD.code
      USING ERRCODE = 'TT020';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION tema.stages_system_guard() FROM PUBLIC;
CREATE TRIGGER stages_system_guard BEFORE UPDATE OR DELETE ON tema.stages
  FOR EACH ROW EXECUTE FUNCTION tema.stages_system_guard();
ALTER TABLE tema.stages ENABLE ALWAYS TRIGGER stages_system_guard;

-- ---------------------------------------------------------------------------------------------
-- 2. The topic ID
-- ---------------------------------------------------------------------------------------------

CREATE TABLE tema.topic_counters (
  year        integer PRIMARY KEY CHECK (year BETWEEN 1000 AND 9999),
  last_value  integer NOT NULL CHECK (last_value >= 1)
);
COMMENT ON TABLE tema.topic_counters IS
  'One topic-number counter per calendar year; written only by tema.next_topic_number inside the registering transaction';
ALTER TABLE tema.topic_counters ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION tema.next_topic_number(p_year integer) RETURNS integer
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  INSERT INTO tema.topic_counters AS c (year, last_value) VALUES (p_year, 1)
  ON CONFLICT (year) DO UPDATE SET last_value = c.last_value + 1
  RETURNING c.last_value
$$;
COMMENT ON FUNCTION tema.next_topic_number(integer) IS
  'The next topic number of the year; the row lock and the transaction make committed numbers gapless';
REVOKE ALL ON FUNCTION tema.next_topic_number(integer) FROM PUBLIC;

-- The same string as formatTopicId (src/modules/pipeline/topic-id.ts).
CREATE FUNCTION tema.format_topic_id(p_year integer, p_number integer) RETURNS text
LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog AS $$
BEGIN
  IF p_year IS NULL OR p_year NOT BETWEEN 1000 AND 9999 OR p_number IS NULL OR p_number < 1 THEN
    RAISE EXCEPTION 'a topic ID needs a four-digit year and a positive number' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  RETURN 'T-' || p_year::text || '-'
      || CASE WHEN p_number >= 1000000 THEN p_number::text ELSE lpad(p_number::text, 6, '0') END;
END $$;
REVOKE ALL ON FUNCTION tema.format_topic_id(integer, integer) FROM PUBLIC;

-- The calendar year of a moment in the settings time zone (the tz database: no fixed offset).
CREATE FUNCTION tema.topic_year(p_at timestamptz) RETURNS integer
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_tz text;
BEGIN
  SELECT tema.setting(s.content, 'timeZone') #>> '{}' INTO v_tz FROM tema.effective_settings(NULL) s;
  IF v_tz IS NULL THEN
    RAISE EXCEPTION 'the settings in force have no time zone' USING ERRCODE = 'TT001';
  END IF;
  RETURN extract(year FROM p_at AT TIME ZONE v_tz)::integer;
END $$;
COMMENT ON FUNCTION tema.topic_year(timestamptz) IS
  'The calendar year of the moment in timeZone of the holding-wide settings in force';
REVOKE ALL ON FUNCTION tema.topic_year(timestamptz) FROM PUBLIC;

-- ---------------------------------------------------------------------------------------------
-- 3, 4. The state machine (§B.2), encoded once more in src/modules/pipeline/state-machine.ts
-- ---------------------------------------------------------------------------------------------

-- The stage code a transition leads to, or null when the machine does not allow it.
CREATE FUNCTION tema.topic_transition_allowed(p_action text, p_stage text, p_state text, p_escalated boolean,
                                              p_role text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog AS $$
  SELECT CASE
    WHEN p_action = 'register' THEN
      CASE WHEN p_stage IS NULL AND p_state IS NULL AND p_escalated IS FALSE AND p_role = 'author' THEN 'new' END
    WHEN p_stage IS NULL OR p_state IS NULL OR p_escalated IS NULL
         OR p_stage NOT IN ('new', 'scored', 'with_curator', 'department_review', 'decision', 'in_progress',
                            'deal', 'money_received', 'closed')
         OR p_state NOT IN ('active', 'returned', 'rejected') THEN NULL
    WHEN p_action = 'assess' THEN
      CASE WHEN p_stage = 'new' AND p_state = 'active' AND NOT p_escalated AND p_role = 'system' THEN 'scored' END
    WHEN p_action = 'reassess' THEN
      CASE WHEN p_state = 'active' AND p_role = 'system' THEN p_stage END
    WHEN p_action = 'route' THEN
      CASE WHEN p_stage = 'scored' AND p_state = 'active' AND NOT p_escalated AND p_role = 'protocol_office'
           THEN 'with_curator' END
    WHEN p_action = 'reroute' THEN
      CASE WHEN p_stage = 'with_curator' AND p_state = 'active' AND NOT p_escalated AND p_role = 'protocol_office'
           THEN 'with_curator' END
    WHEN p_action = 'take' THEN
      CASE WHEN p_state = 'active'
                AND ((p_stage = 'with_curator' AND NOT p_escalated AND p_role = 'curator')
                     OR (p_stage IN ('with_curator', 'department_review') AND p_escalated AND p_role = 'top_executive'))
           THEN 'department_review' END
    WHEN p_action IN ('rework', 'reject') THEN
      CASE WHEN p_state = 'active' AND p_stage IN ('with_curator', 'department_review')
                AND ((NOT p_escalated AND p_role = 'curator') OR (p_escalated AND p_role = 'top_executive'))
           THEN p_stage END
    WHEN p_action = 'escalate' THEN
      CASE WHEN p_state = 'active' AND p_stage IN ('with_curator', 'department_review') AND NOT p_escalated
                AND p_role = 'curator'
           THEN p_stage END
    WHEN p_action = 'resubmit' THEN
      CASE WHEN p_state = 'returned' AND NOT p_escalated AND p_role = 'author' THEN p_stage END
    WHEN p_action = 'resubmit_reroute' THEN
      CASE WHEN p_state = 'returned' AND NOT p_escalated AND p_role = 'author' THEN 'scored' END
  END
$$;
COMMENT ON FUNCTION tema.topic_transition_allowed(text, text, text, boolean, text) IS
  'The state machine of docs/plans/stage-1.md §B.2: the next stage code, or null; same table as state-machine.ts';
REVOKE ALL ON FUNCTION tema.topic_transition_allowed(text, text, text, boolean, text) FROM PUBLIC;

-- The state after a transition: rework returns, reject rejects, everything else leaves the topic active.
CREATE FUNCTION tema.topic_transition_to_state(p_action text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog AS $$
  SELECT CASE p_action WHEN 'rework' THEN 'returned' WHEN 'reject' THEN 'rejected' ELSE 'active' END
$$;
REVOKE ALL ON FUNCTION tema.topic_transition_to_state(text) FROM PUBLIC;

-- Whether an escalation is open after a transition: escalate opens one; a decision (take, rework,
-- reject) resolves it; registration starts without one; everything else leaves it as it was.
CREATE FUNCTION tema.topic_transition_escalated_after(p_action text, p_escalated boolean) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog AS $$
  SELECT CASE
    WHEN p_action = 'escalate' THEN true
    WHEN p_action IN ('register', 'take', 'rework', 'reject') THEN false
    ELSE coalesce(p_escalated, false)
  END
$$;
REVOKE ALL ON FUNCTION tema.topic_transition_escalated_after(text, boolean) FROM PUBLIC;

-- ---------------------------------------------------------------------------------------------
-- 3. Topics
-- ---------------------------------------------------------------------------------------------

CREATE TABLE tema.topics (
  id                   uuid PRIMARY KEY DEFAULT uuidv7(),
  public_id            text NOT NULL UNIQUE CHECK (public_id ~ '^T-[0-9]{4}-[0-9]{6,}$'),
  submission_id        uuid NOT NULL UNIQUE REFERENCES tema.submissions (id),
  author_id            uuid NOT NULL REFERENCES tema.users (id),
  author_company_id    uuid NOT NULL REFERENCES tema.companies (id),
  company_id           uuid NOT NULL REFERENCES tema.companies (id),
  business_line_id     uuid,
  department_id        uuid,
  curator_id           uuid REFERENCES tema.users (id),
  stage_id             uuid NOT NULL REFERENCES tema.stages (id),
  state                text NOT NULL CHECK (state IN ('active', 'returned', 'rejected')),
  confidentiality      smallint NOT NULL CHECK (confidentiality BETWEEN 1 AND 2),
  assessment_mode      text NOT NULL CHECK (assessment_mode IN ('pending', 'ai', 'not_ai_assessed')),
  assessment_reason    text CHECK (assessment_reason IN (
                         'author_choice', 'no_ai_consent', 'consent_withdrawn', 'level', 'settings_off', 'ai_unavailable')),
  original_language    text NOT NULL CHECK (original_language ~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$'),
  language_source      text NOT NULL CHECK (language_source IN ('detected', 'author')),
  card_version_id      uuid NOT NULL,
  revision             integer NOT NULL CHECK (revision >= 1),
  routed_at            timestamptz,
  deadline_at          timestamptz,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT topics_reason_with_mode CHECK ((assessment_mode = 'not_ai_assessed') = (assessment_reason IS NOT NULL)),
  FOREIGN KEY (company_id, business_line_id) REFERENCES tema.business_lines (company_id, id),
  FOREIGN KEY (company_id, department_id) REFERENCES tema.departments (company_id, id)
);
CREATE INDEX topics_author_idx ON tema.topics (author_id, created_at);
CREATE INDEX topics_company_idx ON tema.topics (company_id, stage_id, state);

COMMENT ON TABLE tema.topics IS
  'A registered proposal: current state only; every change is the next revision with its tema.stage_transitions row';
COMMENT ON COLUMN tema.topics.public_id IS 'T-YYYY-NNNNNN (§B.3), set by the database at registration';
COMMENT ON COLUMN tema.topics.company_id IS
  'The current company: until routed, the proposed company or the holding (the routing queue''s unassigned group)';
COMMENT ON COLUMN tema.topics.assessment_mode IS
  'pending until the scoring job (or its failure path) ends it; never pending again';
COMMENT ON COLUMN tema.topics.card_version_id IS
  'The card version in force; a version of this topic (deferred foreign key with topic_card_versions)';

-- Registration: the author's own confirmed submission; everything but the language and the card
-- version is the database's.
CREATE FUNCTION tema.topics_register() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  s       tema.submissions;
  v_year  integer;
BEGIN
  SELECT * INTO s FROM tema.submissions WHERE id = NEW.submission_id FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'the submission does not exist' USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF s.state <> 'confirmed' THEN
    RAISE EXCEPTION 'a topic is registered from a confirmed submission' USING ERRCODE = 'TT002';
  END IF;
  IF tema.actor_id() IS DISTINCT FROM s.author_id THEN
    RAISE EXCEPTION 'a topic is registered by the submission''s author' USING ERRCODE = 'TT003';
  END IF;
  NEW.company_id := coalesce(s.proposed_company_id, tema.holding_id());
  IF NOT EXISTS (SELECT 1 FROM tema.companies c WHERE c.id = NEW.company_id AND c.active) THEN
    RAISE EXCEPTION 'the proposed company is inactive' USING ERRCODE = 'TT004';
  END IF;
  SELECT st.id INTO NEW.stage_id FROM tema.stages st WHERE st.code = 'new' AND st.system AND st.active;
  IF NEW.stage_id IS NULL THEN
    RAISE EXCEPTION 'the system stage new does not exist or is inactive' USING ERRCODE = 'TT005';
  END IF;
  NEW.author_id := s.author_id;
  NEW.author_company_id := s.company_id;
  NEW.confidentiality := s.confidentiality;
  NEW.business_line_id := NULL;
  NEW.department_id := NULL;
  NEW.curator_id := NULL;
  NEW.state := 'active';
  NEW.assessment_mode := 'pending';
  NEW.assessment_reason := NULL;
  NEW.revision := 1;
  NEW.routed_at := NULL;
  NEW.deadline_at := NULL;
  NEW.created_at := now();
  NEW.updated_at := now();
  v_year := tema.topic_year(now());
  NEW.public_id := tema.format_topic_id(v_year, tema.next_topic_number(v_year));
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION tema.topics_register() FROM PUBLIC;
CREATE TRIGGER topics_register BEFORE INSERT ON tema.topics
  FOR EACH ROW EXECUTE FUNCTION tema.topics_register();

-- Update: the next revision; the identity, the author and the level never change; the assessment never
-- returns to pending; never deleted.
CREATE FUNCTION tema.topics_update_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a topic is never deleted' USING ERRCODE = 'TT006';
  END IF;
  IF (to_jsonb(NEW) - 'updated_at') = (to_jsonb(OLD) - 'updated_at') THEN
    NEW.updated_at := OLD.updated_at;
    RETURN NEW;
  END IF;
  IF NEW.id <> OLD.id OR NEW.public_id <> OLD.public_id OR NEW.submission_id <> OLD.submission_id
     OR NEW.author_id <> OLD.author_id OR NEW.author_company_id <> OLD.author_company_id
     OR NEW.confidentiality <> OLD.confidentiality OR NEW.created_at <> OLD.created_at
     OR NEW.original_language <> OLD.original_language OR NEW.language_source <> OLD.language_source THEN
    RAISE EXCEPTION 'the identity, author, level and language of a topic do not change' USING ERRCODE = 'TT006';
  END IF;
  IF NEW.revision IS DISTINCT FROM OLD.revision + 1 THEN
    RAISE EXCEPTION 'a change of a topic is its next revision (%)', OLD.revision + 1 USING ERRCODE = 'TT006';
  END IF;
  IF NEW.assessment_mode = 'pending' AND OLD.assessment_mode <> 'pending' THEN
    RAISE EXCEPTION 'an assessment never returns to pending' USING ERRCODE = 'TT007';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION tema.topics_update_guard() FROM PUBLIC;
CREATE TRIGGER topics_update_guard BEFORE UPDATE OR DELETE ON tema.topics
  FOR EACH ROW EXECUTE FUNCTION tema.topics_update_guard();
ALTER TABLE tema.topics ENABLE ALWAYS TRIGGER topics_update_guard;
CREATE TRIGGER topics_no_truncate BEFORE TRUNCATE ON tema.topics
  FOR EACH STATEMENT EXECUTE FUNCTION tema.reject_change();
ALTER TABLE tema.topics ENABLE ALWAYS TRIGGER topics_no_truncate;

-- ---------------------------------------------------------------------------------------------
-- 5. Card versions
-- ---------------------------------------------------------------------------------------------

CREATE TABLE tema.topic_card_versions (
  id             uuid PRIMARY KEY DEFAULT uuidv7(),
  topic_id       uuid NOT NULL REFERENCES tema.topics (id),
  version        integer NOT NULL CHECK (version >= 1),
  card_draft_id  uuid NOT NULL REFERENCES tema.card_drafts (id),
  fields         jsonb NOT NULL CHECK (
                   tema.is_card_fields(fields)
                   AND NOT (fields ?| ARRAY['title', 'summary', 'counterparty', 'ask', 'timeline_text', 'author_brings'])),
  created_by     uuid NOT NULL REFERENCES tema.users (id),
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (topic_id, version),
  UNIQUE (id, topic_id)
);
COMMENT ON TABLE tema.topic_card_versions IS
  'Insert-only confirmed card versions: structured fields only; free text is in tema.content_texts (owner_type card)';

ALTER TABLE tema.topics ADD CONSTRAINT topics_card_version_of_topic
  FOREIGN KEY (card_version_id, id) REFERENCES tema.topic_card_versions (id, topic_id)
  DEFERRABLE INITIALLY DEFERRED;

CREATE FUNCTION tema.topic_card_versions_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  t  tema.topics;
BEGIN
  SELECT * INTO t FROM tema.topics WHERE id = NEW.topic_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'the topic does not exist' USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF tema.actor_id() IS DISTINCT FROM t.author_id THEN
    RAISE EXCEPTION 'a card version is written by the topic''s author' USING ERRCODE = 'TT015';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM tema.card_drafts d WHERE d.id = NEW.card_draft_id AND d.submission_id = t.submission_id) THEN
    RAISE EXCEPTION 'a card version comes from a draft of the topic''s submission' USING ERRCODE = 'TT016';
  END IF;
  IF jsonb_typeof(NEW.fields -> 'confidentiality') = 'number'
     AND (NEW.fields ->> 'confidentiality')::smallint <> t.confidentiality THEN
    RAISE EXCEPTION 'a card version keeps the topic''s level' USING ERRCODE = 'TT016';
  END IF;
  SELECT coalesce(max(v.version), 0) + 1 INTO NEW.version FROM tema.topic_card_versions v WHERE v.topic_id = NEW.topic_id;
  NEW.created_by := t.author_id;
  NEW.created_at := now();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION tema.topic_card_versions_insert() FROM PUBLIC;
CREATE TRIGGER topic_card_versions_insert BEFORE INSERT ON tema.topic_card_versions
  FOR EACH ROW EXECUTE FUNCTION tema.topic_card_versions_insert();
CREATE TRIGGER topic_card_versions_insert_only BEFORE UPDATE OR DELETE ON tema.topic_card_versions
  FOR EACH ROW EXECUTE FUNCTION tema.reject_change();
CREATE TRIGGER topic_card_versions_no_truncate BEFORE TRUNCATE ON tema.topic_card_versions
  FOR EACH STATEMENT EXECUTE FUNCTION tema.reject_change();
ALTER TABLE tema.topic_card_versions ENABLE ALWAYS TRIGGER topic_card_versions_insert_only;
ALTER TABLE tema.topic_card_versions ENABLE ALWAYS TRIGGER topic_card_versions_no_truncate;

-- ---------------------------------------------------------------------------------------------
-- 4. Stage transitions
-- ---------------------------------------------------------------------------------------------

CREATE TABLE tema.stage_transitions (
  id               uuid PRIMARY KEY DEFAULT uuidv7(),
  topic_id         uuid NOT NULL REFERENCES tema.topics (id),
  revision         integer NOT NULL CHECK (revision >= 1),
  action           text NOT NULL CHECK (action IN (
                     'register', 'assess', 'reassess', 'route', 'reroute', 'take', 'rework', 'reject',
                     'escalate', 'resubmit', 'resubmit_reroute')),
  from_stage_id    uuid REFERENCES tema.stages (id),
  to_stage_id      uuid NOT NULL REFERENCES tema.stages (id),
  from_state       text CHECK (from_state IN ('active', 'returned', 'rejected')),
  to_state         text NOT NULL CHECK (to_state IN ('active', 'returned', 'rejected')),
  escalation_open  boolean NOT NULL DEFAULT false,
  actor_id         uuid REFERENCES tema.users (id),
  actor_role       text NOT NULL CHECK (actor_role IN (
                     'author', 'system', 'protocol_office', 'curator', 'top_executive', 'department_member',
                     'auditor', 'finance_confirmer')),
  decision_id      uuid,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (topic_id, revision),
  CONSTRAINT stage_transitions_register_first CHECK ((action = 'register') = (revision = 1)),
  CONSTRAINT stage_transitions_from_pair CHECK ((from_stage_id IS NULL) = (from_state IS NULL)),
  CONSTRAINT stage_transitions_from_after_register CHECK ((action = 'register') = (from_stage_id IS NULL)),
  CONSTRAINT stage_transitions_system_has_no_person CHECK ((actor_role = 'system') = (actor_id IS NULL))
);
COMMENT ON TABLE tema.stage_transitions IS
  'Insert-only history of a topic''s position: one row per revision, checked against tema.topic_transition_allowed';
COMMENT ON COLUMN tema.stage_transitions.escalation_open IS 'Whether an escalation was open before the transition';
COMMENT ON COLUMN tema.stage_transitions.decision_id IS 'The decision behind take, rework, reject or escalate; foreign key in slice 1.4';

CREATE FUNCTION tema.stage_transitions_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  t          tema.topics;
  prev       tema.stage_transitions;
  v_actor    uuid := tema.actor_id();
  v_from     text;
  v_to       text;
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
  NEW.created_at := now();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION tema.stage_transitions_guard() FROM PUBLIC;
CREATE TRIGGER stage_transitions_guard BEFORE INSERT ON tema.stage_transitions
  FOR EACH ROW EXECUTE FUNCTION tema.stage_transitions_guard();
CREATE TRIGGER stage_transitions_insert_only BEFORE UPDATE OR DELETE ON tema.stage_transitions
  FOR EACH ROW EXECUTE FUNCTION tema.reject_change();
CREATE TRIGGER stage_transitions_no_truncate BEFORE TRUNCATE ON tema.stage_transitions
  FOR EACH STATEMENT EXECUTE FUNCTION tema.reject_change();
ALTER TABLE tema.stage_transitions ENABLE ALWAYS TRIGGER stage_transitions_insert_only;
ALTER TABLE tema.stage_transitions ENABLE ALWAYS TRIGGER stage_transitions_no_truncate;

-- At commit: the topic's current revision has its transition, and the row shows where it led.
CREATE FUNCTION tema.topics_revision_has_transition() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  t  tema.topics;
BEGIN
  SELECT * INTO t FROM tema.topics WHERE id = NEW.id;
  IF NOT EXISTS (SELECT 1 FROM tema.stage_transitions s
                  WHERE s.topic_id = t.id AND s.revision = t.revision
                    AND s.to_stage_id = t.stage_id AND s.to_state = t.state) THEN
    RAISE EXCEPTION 'topic revision % has no stage transition', t.revision USING ERRCODE = 'TT008';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION tema.topics_revision_has_transition() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER topics_revision_has_transition AFTER INSERT OR UPDATE ON tema.topics
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION tema.topics_revision_has_transition();
ALTER TABLE tema.topics ENABLE ALWAYS TRIGGER topics_revision_has_transition;

-- At commit: a confirmed submission has its topic (confirmation is registration, §B.2).
CREATE FUNCTION tema.submissions_confirmed_has_topic() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM tema.topics t WHERE t.submission_id = NEW.id) THEN
    RAISE EXCEPTION 'a confirmed submission is registered as a topic in the same transaction' USING ERRCODE = 'TT017';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION tema.submissions_confirmed_has_topic() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER submissions_confirmed_has_topic AFTER UPDATE ON tema.submissions
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN (NEW.state = 'confirmed' AND OLD.state <> 'confirmed')
  EXECUTE FUNCTION tema.submissions_confirmed_has_topic();
ALTER TABLE tema.submissions ENABLE ALWAYS TRIGGER submissions_confirmed_has_topic;

-- ---------------------------------------------------------------------------------------------
-- 6. Row-level security and grants
-- ---------------------------------------------------------------------------------------------

ALTER TABLE tema.topics ENABLE ROW LEVEL SECURITY;
CREATE POLICY topics_app_read ON tema.topics FOR SELECT TO tema_app
  USING (author_id = (SELECT tema.actor_id())
         OR (company_id = ANY ((SELECT tema.actor_role_company_ids(ARRAY['protocol_office']))::uuid[])
             AND confidentiality <= tema.actor_role_max_level(company_id, ARRAY['protocol_office'])));
CREATE POLICY topics_app_insert ON tema.topics FOR INSERT TO tema_app
  WITH CHECK (author_id = (SELECT tema.actor_id()));
CREATE POLICY topics_worker_read ON tema.topics FOR SELECT TO tema_worker USING (true);
CREATE POLICY topics_worker_update ON tema.topics FOR UPDATE TO tema_worker USING (true) WITH CHECK (true);

GRANT SELECT ON tema.topics TO tema_app;
GRANT INSERT (submission_id, original_language, language_source, card_version_id) ON tema.topics TO tema_app;
GRANT SELECT ON tema.topics TO tema_worker;
GRANT UPDATE (assessment_mode, assessment_reason, stage_id, revision, updated_at) ON tema.topics TO tema_worker;

-- Card versions and transitions follow the topic's visibility (a subquery on tema.topics applies its
-- policies). An author reads the author's and the system's transitions of their own topic, never a
-- decider's (who decided is not shown to the author, §B.4).
ALTER TABLE tema.topic_card_versions ENABLE ROW LEVEL SECURITY;
CREATE POLICY topic_card_versions_app_read ON tema.topic_card_versions FOR SELECT TO tema_app
  USING (EXISTS (SELECT 1 FROM tema.topics t WHERE t.id = topic_card_versions.topic_id));
CREATE POLICY topic_card_versions_app_insert ON tema.topic_card_versions FOR INSERT TO tema_app
  WITH CHECK (EXISTS (SELECT 1 FROM tema.topics t
                       WHERE t.id = topic_card_versions.topic_id AND t.author_id = (SELECT tema.actor_id())));
CREATE POLICY topic_card_versions_worker_read ON tema.topic_card_versions FOR SELECT TO tema_worker USING (true);

GRANT SELECT ON tema.topic_card_versions TO tema_app;
GRANT INSERT (id, topic_id, card_draft_id, fields) ON tema.topic_card_versions TO tema_app;
GRANT SELECT ON tema.topic_card_versions TO tema_worker;

ALTER TABLE tema.stage_transitions ENABLE ROW LEVEL SECURITY;
CREATE POLICY stage_transitions_app_read ON tema.stage_transitions FOR SELECT TO tema_app
  USING (EXISTS (SELECT 1 FROM tema.topics t
                  WHERE t.id = stage_transitions.topic_id
                    AND (t.author_id <> (SELECT tema.actor_id())
                         OR stage_transitions.actor_role IN ('author', 'system'))));
CREATE POLICY stage_transitions_app_insert ON tema.stage_transitions FOR INSERT TO tema_app
  WITH CHECK (action = 'register' AND actor_role = 'author' AND actor_id = (SELECT tema.actor_id()));
CREATE POLICY stage_transitions_worker_read ON tema.stage_transitions FOR SELECT TO tema_worker USING (true);
CREATE POLICY stage_transitions_worker_insert ON tema.stage_transitions FOR INSERT TO tema_worker
  WITH CHECK (actor_id IS NULL AND actor_role = 'system' AND action IN ('assess', 'reassess'));

GRANT SELECT ON tema.stage_transitions TO tema_app;
GRANT INSERT (topic_id, revision, action, actor_id, actor_role) ON tema.stage_transitions TO tema_app;
GRANT SELECT ON tema.stage_transitions TO tema_worker;
GRANT INSERT (topic_id, revision, action, actor_role) ON tema.stage_transitions TO tema_worker;

-- Staff read a submission's segments once its topic is visible to them (§B.4, child tables).
CREATE POLICY content_segments_app_topic_read ON tema.content_segments FOR SELECT TO tema_app
  USING (EXISTS (SELECT 1 FROM tema.topics t WHERE t.submission_id = content_segments.submission_id));

-- ---------------------------------------------------------------------------------------------
-- 7. A rights request about a topic
-- ---------------------------------------------------------------------------------------------

ALTER TABLE tema.data_subject_requests ADD COLUMN subject_topic_id uuid REFERENCES tema.topics (id);
COMMENT ON COLUMN tema.data_subject_requests.subject_topic_id IS
  'The topic the request is about (an explanation or an objection), a topic of the requester; null otherwise';

CREATE FUNCTION tema.data_subject_requests_subject_topic() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW.subject_topic_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM tema.topics t WHERE t.id = NEW.subject_topic_id AND t.author_id = NEW.user_id) THEN
    RAISE EXCEPTION 'a request names a topic of its requester' USING ERRCODE = 'TD006';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION tema.data_subject_requests_subject_topic() FROM PUBLIC;
CREATE TRIGGER data_subject_requests_subject_topic BEFORE INSERT ON tema.data_subject_requests
  FOR EACH ROW EXECUTE FUNCTION tema.data_subject_requests_subject_topic();
GRANT INSERT (subject_topic_id) ON tema.data_subject_requests TO tema_app;

-- ---------------------------------------------------------------------------------------------
-- 8. What an author may choose at intake
-- ---------------------------------------------------------------------------------------------
-- Every active company (the proposed-company choice) with its dictionary name, and for each company
-- where the actor holds an active author membership the levels they may submit at: 1, and 2 while
-- intake.acceptHigherLevelsManualOnly is on there and their own level reaches it. Codes and IDs only;
-- the names are dictionary data per locale, rendered by the interface.
CREATE FUNCTION tema.intake_choices()
RETURNS TABLE (company_id uuid, parent_id uuid, name_i18n jsonb, submission_levels smallint[])
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := tema.actor_id();
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'intake choices are read with an actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN QUERY
  WITH mine AS (
    SELECT DISTINCT m.company_id AS id
      FROM tema.memberships m
      JOIN tema.users u ON u.id = m.user_id AND u.status = 'active'
     WHERE m.user_id = v_actor AND m.role_code = 'author'
       AND m.valid_from <= now() AND (m.valid_to IS NULL OR m.valid_to > now())
  ), levels AS (
    SELECT mi.id,
           CASE WHEN tema.actor_role_max_level(mi.id, ARRAY['author']) >= 2
                 AND coalesce((SELECT tema.setting(s.content, 'intake.acceptHigherLevelsManualOnly')
                                 FROM tema.effective_settings(CASE WHEN mi.id = tema.holding_id() THEN NULL ELSE mi.id END) s),
                              'false'::jsonb) = 'true'::jsonb
                THEN ARRAY[1, 2]::smallint[] ELSE ARRAY[1]::smallint[] END AS lv
      FROM mine mi
  )
  SELECT c.id, c.parent_id, c.name_i18n, coalesce(l.lv, '{}'::smallint[])
    FROM tema.companies c LEFT JOIN levels l ON l.id = c.id
   WHERE c.active
   ORDER BY c.parent_id NULLS FIRST, c.code;
END $$;
COMMENT ON FUNCTION tema.intake_choices() IS
  'Active companies (ID, parent, name_i18n) and the levels the actor may submit at from each of their author companies';
REVOKE ALL ON FUNCTION tema.intake_choices() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tema.intake_choices() TO tema_app;

-- migrate:down
DO $$ BEGIN
  RAISE EXCEPTION 'forward-only migration: restore from backup (docs/OPERATIONS.md)';
END $$;
