-- migrate:up
-- Routing: system proposals, routing events, keywords per business line, curator candidates (Stage 1,
-- slice 1.4; docs/plans/stage-1.md §B.1 "tema.routing_proposals", "tema.routing_events", "Dictionary and
-- config changes", §E.1, slice 1.4).
--
-- 1. tema.business_lines.keywords_i18n: keywords per locale for the routing rules ({"en": ["copper",
--    ...], "ru": [...]}), dictionary data, never user text. A constant default adds the column without
--    rewriting the table. Revisions: tema.dictionary_revision_matches_row compares the whole row
--    (to_jsonb), so a revision row now carries keywords_i18n and must match it; the trigger needs no
--    change (tests/routing-db.test.ts proves it). tema_app may update the column (dictionary.write,
--    business_lines_app_update); tema_worker reads it (a column grant by name, as
--    20261213180000_worker_reference_columns.sql asks).
-- 2. tema.routing_proposals, insert-only, made by the system (the worker): the company, line,
--    department and curator the rules propose for one topic revision, the settings version they read,
--    and an explanation of matched rule IDs and other codes, never user text
--    (tema.is_routing_explanation). The guard checks that the proposal is for the topic's current
--    revision and that its parts belong together: an active line and department of the proposed
--    company, a curator who is a routing candidate there. Read by the staff who see the topic, never by
--    its author (the proposal names a curator).
-- 3. tema.routing_events, insert-only: what the protocol office decided, one row per route or reroute
--    transition (same topic and revision). Written only by tema.route_topic (20261214231100), which is
--    the only writer of route and reroute transitions: tema_app has no grant. The guard: decided_by is
--    the actor; the topic row shows the event; followed_proposal is computed, not taken from the caller.
-- 4. tema.routing_candidates(company, line): the curators to whom a topic of that company and line may
--    be routed: active users with a second factor and an active curator membership in the company or
--    a parent, for every line or for this line. It returns membership IDs, user IDs, the level and
--    whether the person is the line's default curator; nothing else about people. The worker (the
--    proposal job) calls it for any company; the application only for companies where the actor is
--    the protocol office.
-- 5. audit.writer_actions: the worker may append routing.proposed (entry version 1, subject topic) as
--    the system. Additive registry row; no entry is written or changed (ADR 0007).
--
-- Errors (SQLSTATE):
--   TR008 a routing proposal for another revision, with parts that do not belong together, or an
--         explanation that is not codes
--   TR009 a routing event whose decider is not the actor, or which the topic row does not show
--   TR010 routing candidates of a company outside the actor's protocol-office scope
--
-- Down path: restore from backup (forward-only).

-- ---------------------------------------------------------------------------------------------
-- 1. Keywords per business line
-- ---------------------------------------------------------------------------------------------

-- {"<locale>": ["keyword", ...], ...}: at most 200 keywords per locale, each 1 to 100 characters after
-- trimming, no line breaks.
CREATE FUNCTION tema.is_i18n_keywords(v jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  k     text;
  list  jsonb;
  item  jsonb;
BEGIN
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN
    RETURN false;
  END IF;
  FOR k, list IN SELECT * FROM jsonb_each(v) LOOP
    IF k !~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$' OR jsonb_typeof(list) <> 'array' OR jsonb_array_length(list) > 200 THEN
      RETURN false;
    END IF;
    FOR item IN SELECT e.value FROM jsonb_array_elements(list) e LOOP
      IF jsonb_typeof(item) <> 'string' OR btrim(item #>> '{}') = '' OR length(item #>> '{}') > 100
         OR (item #>> '{}') ~ '[\r\n]' THEN
        RETURN false;
      END IF;
    END LOOP;
  END LOOP;
  RETURN true;
END $$;
COMMENT ON FUNCTION tema.is_i18n_keywords(jsonb) IS
  'Keywords per locale: an object of locale codes to arrays of at most 200 one-line strings of 1 to 100 characters';
-- The value check of a CHECK constraint needs EXECUTE of the writing role: the application writes lines.
REVOKE ALL ON FUNCTION tema.is_i18n_keywords(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tema.is_i18n_keywords(jsonb) TO tema_app;

ALTER TABLE tema.business_lines
  ADD COLUMN keywords_i18n jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (tema.is_i18n_keywords(keywords_i18n));
COMMENT ON COLUMN tema.business_lines.keywords_i18n IS
  'Routing keywords per locale (dictionary data, revisioned with the row); read by the routing rules';

GRANT UPDATE (keywords_i18n) ON tema.business_lines TO tema_app;
GRANT SELECT (keywords_i18n) ON tema.business_lines TO tema_worker;

-- ---------------------------------------------------------------------------------------------
-- 2. Routing proposals
-- ---------------------------------------------------------------------------------------------

-- An explanation is codes only: an object with `rule_ids` (an array of lower-case rule codes) and other
-- keys whose values are codes, UUIDs, integers, booleans, null, or arrays of those. A string with a
-- space, an upper-case letter or more than 64 characters is refused, so a sentence or a quoted
-- fragment of the card cannot be stored.
CREATE FUNCTION tema.is_routing_code_value(v jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE jsonb_typeof(v)
    WHEN 'string' THEN (v #>> '{}') ~ '^[a-z0-9][a-z0-9_.:-]{0,63}$'
    WHEN 'number' THEN (v #>> '{}') ~ '^(0|[1-9][0-9]{0,8})$'
    WHEN 'boolean' THEN true
    WHEN 'null' THEN true
    ELSE false
  END
$$;

CREATE FUNCTION tema.is_routing_explanation(v jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  k     text;
  val   jsonb;
  item  jsonb;
BEGIN
  IF v IS NULL OR jsonb_typeof(v) <> 'object' OR jsonb_typeof(v -> 'rule_ids') IS DISTINCT FROM 'array' THEN
    RETURN false;
  END IF;
  FOR k, val IN SELECT * FROM jsonb_each(v) LOOP
    IF k !~ '^[a-z][a-z0-9_]{0,40}$' THEN
      RETURN false;
    END IF;
    IF jsonb_typeof(val) = 'array' THEN
      IF jsonb_array_length(val) > 200 THEN
        RETURN false;
      END IF;
      FOR item IN SELECT e.value FROM jsonb_array_elements(val) e LOOP
        IF NOT tema.is_routing_code_value(item) OR (k = 'rule_ids' AND jsonb_typeof(item) <> 'string') THEN
          RETURN false;
        END IF;
      END LOOP;
    ELSIF NOT tema.is_routing_code_value(val) THEN
      RETURN false;
    END IF;
  END LOOP;
  RETURN true;
END $$;
COMMENT ON FUNCTION tema.is_routing_explanation(jsonb) IS
  'A routing explanation: rule_ids plus other keys, all values codes, UUIDs, integers, booleans or null; never text';
-- The worker writes proposals, so it runs the CHECK's value checks (the second is called by the first).
REVOKE ALL ON FUNCTION tema.is_routing_code_value(jsonb), tema.is_routing_explanation(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tema.is_routing_code_value(jsonb), tema.is_routing_explanation(jsonb) TO tema_worker;

CREATE TABLE tema.routing_proposals (
  id                         uuid PRIMARY KEY DEFAULT uuidv7(),
  topic_id                   uuid NOT NULL REFERENCES tema.topics (id),
  topic_revision             integer NOT NULL CHECK (topic_revision >= 1),
  proposed_company_id        uuid NOT NULL REFERENCES tema.companies (id),
  proposed_business_line_id  uuid,
  proposed_department_id     uuid,
  proposed_curator_id        uuid REFERENCES tema.users (id),
  settings_version_id        uuid REFERENCES tema.config_versions (id),
  explanation                jsonb NOT NULL CHECK (tema.is_routing_explanation(explanation)),
  created_at                 timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (proposed_company_id, proposed_business_line_id) REFERENCES tema.business_lines (company_id, id),
  FOREIGN KEY (proposed_company_id, proposed_department_id) REFERENCES tema.departments (company_id, id),
  UNIQUE (id, topic_id)
);
CREATE INDEX routing_proposals_topic_idx ON tema.routing_proposals (topic_id, topic_revision);
COMMENT ON TABLE tema.routing_proposals IS
  'Insert-only system proposals: company, line, department and curator for one topic revision, with rule codes';
COMMENT ON COLUMN tema.routing_proposals.explanation IS
  'Matched rule IDs and other codes (tema.is_routing_explanation); never user text';

-- The curators of a company and line to whom a topic may be routed (see 4 below for the rules).
CREATE FUNCTION tema.routing_curator_ok(p_user_id uuid, p_company_id uuid, p_business_line_id uuid,
                                        p_level smallint) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  WITH RECURSIVE ancestors(id, depth) AS (
    SELECT p_company_id, 0
    UNION ALL
    SELECT c.parent_id, a.depth + 1 FROM tema.companies c JOIN ancestors a ON c.id = a.id
     WHERE c.parent_id IS NOT NULL AND a.depth < 64
  )
  SELECT EXISTS (
    SELECT 1
      FROM tema.memberships m
      JOIN tema.users u ON u.id = m.user_id AND u.status = 'active' AND u.two_factor_enabled
     WHERE m.user_id = p_user_id AND m.role_code = 'curator'
       AND m.company_id IN (SELECT id FROM ancestors)
       AND (m.business_line_id IS NULL OR m.business_line_id = p_business_line_id)
       AND m.max_confidentiality >= p_level
       AND m.valid_from <= now() AND (m.valid_to IS NULL OR m.valid_to > now()))
$$;
REVOKE ALL ON FUNCTION tema.routing_curator_ok(uuid, uuid, uuid, smallint) FROM PUBLIC;

CREATE FUNCTION tema.routing_proposals_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  t  tema.topics;
BEGIN
  SELECT * INTO t FROM tema.topics WHERE id = NEW.topic_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'the topic does not exist' USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF NEW.topic_revision IS DISTINCT FROM t.revision THEN
    RAISE EXCEPTION 'a routing proposal is for the topic''s current revision (%)', t.revision USING ERRCODE = 'TR008';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM tema.companies c WHERE c.id = NEW.proposed_company_id AND c.active)
     OR (NEW.proposed_business_line_id IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM tema.business_lines b WHERE b.id = NEW.proposed_business_line_id AND b.active))
     OR (NEW.proposed_department_id IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM tema.departments d WHERE d.id = NEW.proposed_department_id AND d.active)) THEN
    RAISE EXCEPTION 'a routing proposal names an active company, line and department' USING ERRCODE = 'TR008';
  END IF;
  IF NEW.proposed_curator_id IS NOT NULL
     AND NOT tema.routing_curator_ok(NEW.proposed_curator_id, NEW.proposed_company_id, NEW.proposed_business_line_id,
                                     t.confidentiality) THEN
    RAISE EXCEPTION 'a proposed curator is a routing candidate of the company and line' USING ERRCODE = 'TR008';
  END IF;
  NEW.created_at := now();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION tema.routing_proposals_guard() FROM PUBLIC;
CREATE TRIGGER routing_proposals_guard BEFORE INSERT ON tema.routing_proposals
  FOR EACH ROW EXECUTE FUNCTION tema.routing_proposals_guard();
CREATE TRIGGER routing_proposals_insert_only BEFORE UPDATE OR DELETE ON tema.routing_proposals
  FOR EACH ROW EXECUTE FUNCTION tema.reject_change();
CREATE TRIGGER routing_proposals_no_truncate BEFORE TRUNCATE ON tema.routing_proposals
  FOR EACH STATEMENT EXECUTE FUNCTION tema.reject_change();
ALTER TABLE tema.routing_proposals ENABLE ALWAYS TRIGGER routing_proposals_guard;
ALTER TABLE tema.routing_proposals ENABLE ALWAYS TRIGGER routing_proposals_insert_only;
ALTER TABLE tema.routing_proposals ENABLE ALWAYS TRIGGER routing_proposals_no_truncate;

-- Staff who see the topic read its proposals; its author does not (a proposal names a curator).
ALTER TABLE tema.routing_proposals ENABLE ROW LEVEL SECURITY;
CREATE POLICY routing_proposals_app_read ON tema.routing_proposals FOR SELECT TO tema_app
  USING (EXISTS (SELECT 1 FROM tema.topics t
                  WHERE t.id = routing_proposals.topic_id AND t.author_id <> (SELECT tema.actor_id())));
CREATE POLICY routing_proposals_worker_read ON tema.routing_proposals FOR SELECT TO tema_worker USING (true);
CREATE POLICY routing_proposals_worker_insert ON tema.routing_proposals FOR INSERT TO tema_worker WITH CHECK (true);
GRANT SELECT ON tema.routing_proposals TO tema_app;
GRANT SELECT ON tema.routing_proposals TO tema_worker;
GRANT INSERT (id, topic_id, topic_revision, proposed_company_id, proposed_business_line_id, proposed_department_id,
              proposed_curator_id, settings_version_id, explanation)
  ON tema.routing_proposals TO tema_worker;

-- ---------------------------------------------------------------------------------------------
-- 3. Routing events
-- ---------------------------------------------------------------------------------------------

CREATE TABLE tema.routing_events (
  id                 uuid PRIMARY KEY DEFAULT uuidv7(),
  topic_id           uuid NOT NULL REFERENCES tema.topics (id),
  topic_revision     integer NOT NULL CHECK (topic_revision >= 2),
  proposal_id        uuid,
  company_id         uuid NOT NULL REFERENCES tema.companies (id),
  business_line_id   uuid,
  department_id      uuid,
  curator_id         uuid REFERENCES tema.users (id),
  decided_by         uuid NOT NULL REFERENCES tema.users (id),
  followed_proposal  boolean NOT NULL DEFAULT false,
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (topic_id, topic_revision),
  FOREIGN KEY (proposal_id, topic_id) REFERENCES tema.routing_proposals (id, topic_id),
  FOREIGN KEY (company_id, business_line_id) REFERENCES tema.business_lines (company_id, id),
  FOREIGN KEY (company_id, department_id) REFERENCES tema.departments (company_id, id),
  CONSTRAINT routing_events_followed_needs_proposal CHECK (NOT followed_proposal OR proposal_id IS NOT NULL)
);
COMMENT ON TABLE tema.routing_events IS
  'Insert-only routing decisions of the protocol office: one per route or reroute transition (same topic and revision)';
COMMENT ON COLUMN tema.routing_events.topic_revision IS 'The topic revision the route or reroute transition created';
COMMENT ON COLUMN tema.routing_events.followed_proposal IS
  'Computed: the event names the proposal''s company, line, department and curator';

CREATE FUNCTION tema.routing_events_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  t  tema.topics;
  p  tema.routing_proposals;
BEGIN
  IF tema.actor_id() IS NULL OR NEW.decided_by IS DISTINCT FROM tema.actor_id() THEN
    RAISE EXCEPTION 'a routing event is decided by the actor' USING ERRCODE = 'TR009';
  END IF;
  SELECT * INTO t FROM tema.topics WHERE id = NEW.topic_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'the topic does not exist' USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF NEW.topic_revision IS DISTINCT FROM t.revision OR t.routed_at IS NULL
     OR t.company_id IS DISTINCT FROM NEW.company_id
     OR t.business_line_id IS DISTINCT FROM NEW.business_line_id
     OR t.department_id IS DISTINCT FROM NEW.department_id
     OR t.curator_id IS DISTINCT FROM NEW.curator_id THEN
    RAISE EXCEPTION 'the topic row does not show the routing event' USING ERRCODE = 'TR009';
  END IF;
  NEW.followed_proposal := false;
  IF NEW.proposal_id IS NOT NULL THEN
    SELECT * INTO p FROM tema.routing_proposals x WHERE x.id = NEW.proposal_id;
    NEW.followed_proposal := FOUND
      AND p.proposed_company_id = NEW.company_id
      AND p.proposed_business_line_id IS NOT DISTINCT FROM NEW.business_line_id
      AND p.proposed_department_id IS NOT DISTINCT FROM NEW.department_id
      AND p.proposed_curator_id IS NOT DISTINCT FROM NEW.curator_id;
  END IF;
  NEW.created_at := now();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION tema.routing_events_guard() FROM PUBLIC;
CREATE TRIGGER routing_events_guard BEFORE INSERT ON tema.routing_events
  FOR EACH ROW EXECUTE FUNCTION tema.routing_events_guard();
CREATE TRIGGER routing_events_insert_only BEFORE UPDATE OR DELETE ON tema.routing_events
  FOR EACH ROW EXECUTE FUNCTION tema.reject_change();
CREATE TRIGGER routing_events_no_truncate BEFORE TRUNCATE ON tema.routing_events
  FOR EACH STATEMENT EXECUTE FUNCTION tema.reject_change();
ALTER TABLE tema.routing_events ENABLE ALWAYS TRIGGER routing_events_guard;
ALTER TABLE tema.routing_events ENABLE ALWAYS TRIGGER routing_events_insert_only;
ALTER TABLE tema.routing_events ENABLE ALWAYS TRIGGER routing_events_no_truncate;

-- Staff who see the topic read its routing events; its author does not. No insert grant: only
-- tema.route_topic writes them. The worker has nothing (§E.1).
ALTER TABLE tema.routing_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY routing_events_app_read ON tema.routing_events FOR SELECT TO tema_app
  USING (EXISTS (SELECT 1 FROM tema.topics t
                  WHERE t.id = routing_events.topic_id AND t.author_id <> (SELECT tema.actor_id())));
GRANT SELECT ON tema.routing_events TO tema_app;

-- ---------------------------------------------------------------------------------------------
-- 4. Curator candidates
-- ---------------------------------------------------------------------------------------------
-- Active users with a second factor (staff roles count only with one, ADR 0006) holding an active
-- curator membership in the company or one of its parents, for every line (business_line_id null) or
-- for this line. A topic without a line takes curators for every line only. The level is returned so
-- that the caller keeps only curators at or above the topic's level; tema.route_topic checks it again.
CREATE FUNCTION tema.routing_candidates(p_company_id uuid, p_business_line_id uuid)
RETURNS TABLE (membership_id uuid, user_id uuid, max_confidentiality smallint, default_curator boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF p_company_id IS NULL THEN
    RAISE EXCEPTION 'routing candidates need a company' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF session_user <> 'tema_worker'
     AND NOT (p_company_id = ANY (tema.actor_role_company_ids(ARRAY['protocol_office']))) THEN
    RAISE EXCEPTION 'routing candidates are read by the protocol office of the company' USING ERRCODE = 'TR010';
  END IF;
  RETURN QUERY
  WITH RECURSIVE ancestors(id, depth) AS (
    SELECT p_company_id, 0
    UNION ALL
    SELECT c.parent_id, a.depth + 1 FROM tema.companies c JOIN ancestors a ON c.id = a.id
     WHERE c.parent_id IS NOT NULL AND a.depth < 64
  )
  SELECT m.id, m.user_id, m.max_confidentiality,
         EXISTS (SELECT 1 FROM tema.business_lines b
                  WHERE b.id = p_business_line_id AND b.company_id = p_company_id
                    AND b.default_curator_id = m.user_id)
    FROM tema.memberships m
    JOIN tema.users u ON u.id = m.user_id AND u.status = 'active' AND u.two_factor_enabled
   WHERE m.role_code = 'curator'
     AND m.company_id IN (SELECT a.id FROM ancestors a)
     AND (m.business_line_id IS NULL OR m.business_line_id = p_business_line_id)
     AND m.valid_from <= now() AND (m.valid_to IS NULL OR m.valid_to > now())
   ORDER BY m.user_id, m.id;
END $$;
COMMENT ON FUNCTION tema.routing_candidates(uuid, uuid) IS
  'Curator memberships a topic of the company and line may be routed to: membership and user IDs, level, default-curator flag';
REVOKE ALL ON FUNCTION tema.routing_candidates(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tema.routing_candidates(uuid, uuid) TO tema_app, tema_worker;

-- ---------------------------------------------------------------------------------------------
-- 5. The worker appends routing.proposed
-- ---------------------------------------------------------------------------------------------
INSERT INTO audit.writer_actions (writer, action, entry_version, subject_type) VALUES
  ('tema_worker', 'routing.proposed', 1, 'topic');

-- migrate:down
DO $$ BEGIN
  RAISE EXCEPTION 'forward-only migration: restore from backup (docs/OPERATIONS.md)';
END $$;
