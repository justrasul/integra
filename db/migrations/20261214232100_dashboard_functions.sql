-- migrate:up
-- The read models of the executive "Today" screen (Stage 1, slice 1.5; docs/plans/stage-1.md slice 1.5,
-- §C.2 `dashboard.read`, §F.0.2 `dashboard.viewed`; docs/PRODUCT.md DB-1).
--
-- Three SECURITY DEFINER functions with a fixed search_path. Each refuses a call without a bound actor,
-- reads only the actor's companies and leaves out every topic above the actor's level, and returns
-- counts, IDs, codes and times only: the interface renders the labels.
--
-- 1. tema.dashboard_scope(company, roles), internal: the company and its descendants, each with the
--    highest level the actor holds there through the roles (tema.actor_role_max_level: memberships of
--    the company or a parent, second factor, active, valid). Refuses (TL004) without an actor, or when
--    the company is not in tema.actor_role_company_ids(roles).
-- 2. tema.dashboard_funnel(company): one row per stage (every active stage, and any stage that holds or
--    held a topic of the scope), in sort order: the topics in the stage now by state (active, of which
--    escalated; returned; rejected), the topics that ever entered the stage (`reached_count`: a
--    transition into it from another stage, registration included), the stays that ended (`left_count`)
--    and their median length in seconds (calendar time, from entering the stage to the next transition
--    to another stage; null when no stay has ended). Scope roles: top_executive, protocol_office.
-- 3. tema.dashboard_queue(): "Waiting for you": the open escalations on which the actor may decide now as
--    the top executive (tema.actor_topic_grants topic.decide in that role, and tema.topic_decision_open),
--    never on a topic the actor authored; most urgent first (due time, no due time last, then the time
--    raised). IDs and times; the application builds the rows with the decision queue of slice 1.4.
-- 4. tema.dashboard_overdue(company): the facts the overdue list is computed from, for every open topic
--    of the scope (state active or returned, a stage that is not terminal): its stage and state, its open
--    escalation (raised, due), when its current clock started (the last transition that changed its stage
--    or state), its last activity (the newest transition or meeting mark), and the stage's SLA entry in
--    force for its company (the active tema.slas row of the nearest company on the way up, else the
--    holding-wide row). The application applies the work calendar and the deadlines.* settings
--    (src/modules/analytics/overdue.ts): which rule a topic breaks depends on working days and holidays,
--    which live in the calendar document, not here.
--
-- Index. tema.topics is read by company: topics_company_idx (company_id, stage_id, state) of
-- 20261214170000 serves every scope above; tests/dashboard.test.ts checks with EXPLAIN that the funnel's
-- scan of tema.topics can use it. tema.meeting_marks has (topic_id, created_at) (20261214232000); the
-- transitions are read through their (topic_id, revision) key.
--
-- Errors (SQLSTATE): TL004 a dashboard read without an actor, or for a company outside the actor's scope.
--
-- Down path: restore from backup (forward-only).

-- ---------------------------------------------------------------------------------------------
-- 1. The scope
-- ---------------------------------------------------------------------------------------------

CREATE FUNCTION tema.dashboard_scope(p_company_id uuid, p_roles text[])
RETURNS TABLE (company_id uuid, max_level smallint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
BEGIN
  IF tema.actor_id() IS NULL THEN
    RAISE EXCEPTION 'a dashboard is read by a person' USING ERRCODE = 'TL004';
  END IF;
  IF p_company_id IS NULL OR NOT (p_company_id = ANY (tema.actor_role_company_ids(p_roles))) THEN
    RAISE EXCEPTION 'the company is outside the actor''s dashboard scope' USING ERRCODE = 'TL004';
  END IF;
  RETURN QUERY
    WITH RECURSIVE subtree(id, depth) AS (
      SELECT p_company_id, 0
      UNION ALL
      SELECT c.id, s.depth + 1 FROM tema.companies c JOIN subtree s ON c.parent_id = s.id WHERE s.depth < 64
    )
    SELECT s.id, tema.actor_role_max_level(s.id, p_roles) FROM subtree s;
END $$;
COMMENT ON FUNCTION tema.dashboard_scope(uuid, text[]) IS
  'Internal: the company''s subtree with the actor''s level through the roles; TL004 without an actor or out of scope';
REVOKE ALL ON FUNCTION tema.dashboard_scope(uuid, text[]) FROM PUBLIC;

-- ---------------------------------------------------------------------------------------------
-- 2. The funnel
-- ---------------------------------------------------------------------------------------------

CREATE FUNCTION tema.dashboard_funnel(p_company_id uuid)
RETURNS TABLE (stage_id uuid, stage_code text, sort_order integer, is_terminal boolean, stage_active boolean,
               active_count integer, escalated_count integer, returned_count integer, rejected_count integer,
               reached_count integer, left_count integer, median_seconds_in_stage bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_companies  uuid[];
  v_levels     smallint[];
BEGIN
  SELECT array_agg(x.company_id), array_agg(x.max_level) INTO v_companies, v_levels
    FROM tema.dashboard_scope(p_company_id, ARRAY['top_executive', 'protocol_office']) x;
  RETURN QUERY
    WITH scope AS (
      SELECT s.company_id, s.max_level FROM unnest(v_companies, v_levels) AS s(company_id, max_level)
    ), topics AS (
      SELECT t.id, t.stage_id, t.state, t.open_escalation_id
        FROM tema.topics t JOIN scope s ON s.company_id = t.company_id
       WHERE t.confidentiality <= s.max_level
    ), now_counts AS (
      SELECT tp.stage_id,
             count(*) FILTER (WHERE tp.state = 'active')::integer AS active_n,
             count(*) FILTER (WHERE tp.state = 'active' AND tp.open_escalation_id IS NOT NULL)::integer AS escalated_n,
             count(*) FILTER (WHERE tp.state = 'returned')::integer AS returned_n,
             count(*) FILTER (WHERE tp.state = 'rejected')::integer AS rejected_n
        FROM topics tp GROUP BY tp.stage_id
    ), entries AS (
      -- Each entry into a stage, and when the topic next moved to another stage (null: still there).
      SELECT x.topic_id, x.to_stage_id AS entered_id, x.created_at AS entered_at,
             lead(x.created_at) OVER (PARTITION BY x.topic_id ORDER BY x.revision) AS left_at
        FROM tema.stage_transitions x JOIN topics tp ON tp.id = x.topic_id
       WHERE x.from_stage_id IS DISTINCT FROM x.to_stage_id
    ), stays AS (
      SELECT e.entered_id,
             count(DISTINCT e.topic_id)::integer AS reached_n,
             count(e.left_at)::integer AS left_n,
             extract(epoch FROM percentile_cont(0.5) WITHIN GROUP (ORDER BY e.left_at - e.entered_at))::bigint
               AS median_s
        FROM entries e GROUP BY e.entered_id
    )
    SELECT st.id, st.code, st.sort_order, st.is_terminal, st.active,
           coalesce(n.active_n, 0), coalesce(n.escalated_n, 0), coalesce(n.returned_n, 0),
           coalesce(n.rejected_n, 0), coalesce(y.reached_n, 0), coalesce(y.left_n, 0), y.median_s
      FROM tema.stages st
      LEFT JOIN now_counts n ON n.stage_id = st.id
      LEFT JOIN stays y ON y.entered_id = st.id
     WHERE st.active OR n.stage_id IS NOT NULL OR y.entered_id IS NOT NULL
     ORDER BY st.sort_order, st.code;
END $$;
COMMENT ON FUNCTION tema.dashboard_funnel(uuid) IS
  'Per stage, for the company''s subtree up to the actor''s level: counts now by state, entries, ended stays and their median seconds';
REVOKE ALL ON FUNCTION tema.dashboard_funnel(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tema.dashboard_funnel(uuid) TO tema_app;

-- ---------------------------------------------------------------------------------------------
-- 3. Waiting for you
-- ---------------------------------------------------------------------------------------------

CREATE FUNCTION tema.dashboard_queue()
RETURNS TABLE (topic_id uuid, company_id uuid, stage_code text, escalation_id uuid, raised_at timestamptz,
               due_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_actor      uuid := tema.actor_id();
  v_companies  uuid[];
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'a dashboard is read by a person' USING ERRCODE = 'TL004';
  END IF;
  v_companies := tema.actor_role_company_ids(ARRAY['top_executive']);
  RETURN QUERY
    SELECT t.id, t.company_id, st.code, e.id, e.created_at, e.due_at
      FROM tema.topics t
      JOIN tema.escalations e ON e.id = t.open_escalation_id
      JOIN tema.stages st ON st.id = t.stage_id
     WHERE t.company_id = ANY (v_companies)
       AND t.state = 'active'
       AND t.author_id <> v_actor
       AND EXISTS (SELECT 1 FROM tema.actor_topic_grants(t, 'topic.decide') g WHERE g.role_code = 'top_executive')
       AND tema.topic_decision_open(t, 'top_executive')
     ORDER BY e.due_at NULLS LAST, e.created_at, t.id;
END $$;
COMMENT ON FUNCTION tema.dashboard_queue() IS
  'Open escalations on which the actor may decide now as the top executive, most urgent first: IDs and times';
REVOKE ALL ON FUNCTION tema.dashboard_queue() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tema.dashboard_queue() TO tema_app;

-- ---------------------------------------------------------------------------------------------
-- 4. The facts of the overdue list
-- ---------------------------------------------------------------------------------------------

CREATE FUNCTION tema.dashboard_overdue(p_company_id uuid)
RETURNS TABLE (topic_id uuid, public_id text, company_id uuid, business_line_id uuid, card_version_id uuid,
               stage_code text, state text, confidentiality smallint, assessment_mode text,
               escalation_id uuid, escalation_raised_at timestamptz, escalation_due_at timestamptz,
               clock_started_at timestamptz, last_activity_at timestamptz,
               sla_id uuid, sla_value integer, sla_unit text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_companies  uuid[];
  v_levels     smallint[];
BEGIN
  SELECT array_agg(x.company_id), array_agg(x.max_level) INTO v_companies, v_levels
    FROM tema.dashboard_scope(p_company_id, ARRAY['top_executive', 'protocol_office']) x;
  RETURN QUERY
    WITH RECURSIVE scope AS (
      SELECT s.company_id, s.max_level FROM unnest(v_companies, v_levels) AS s(company_id, max_level)
    ), ancestors(company_id, ancestor_id, depth) AS (
      SELECT s.company_id, s.company_id, 0 FROM scope s
      UNION ALL
      SELECT a.company_id, c.parent_id, a.depth + 1
        FROM ancestors a JOIN tema.companies c ON c.id = a.ancestor_id
       WHERE c.parent_id IS NOT NULL AND a.depth < 64
    ), sla AS (
      -- The SLA entry in force per company and stage: the nearest company's active row, else the
      -- holding-wide one (company_id null).
      SELECT DISTINCT ON (x.company_id, x.stage_id) x.company_id, x.stage_id, x.id, x.duration_value,
             x.duration_unit
        FROM (SELECT a.company_id, s.stage_id, s.id, s.duration_value, s.duration_unit, a.depth AS priority
                FROM ancestors a JOIN tema.slas s ON s.company_id = a.ancestor_id AND s.active
              UNION ALL
              SELECT sc.company_id, s.stage_id, s.id, s.duration_value, s.duration_unit, 1000000
                FROM scope sc CROSS JOIN tema.slas s
               WHERE s.company_id IS NULL AND s.active) x
       ORDER BY x.company_id, x.stage_id, x.priority
    ), open_topics AS (
      SELECT t.id, t.public_id, t.company_id, t.business_line_id, t.card_version_id, t.stage_id, t.state,
             t.confidentiality, t.assessment_mode, t.open_escalation_id
        FROM tema.topics t
        JOIN scope s ON s.company_id = t.company_id
        JOIN tema.stages st ON st.id = t.stage_id
       WHERE t.confidentiality <= s.max_level
         AND t.state IN ('active', 'returned')
         AND NOT st.is_terminal
    )
    SELECT o.id, o.public_id, o.company_id, o.business_line_id, o.card_version_id, st.code, o.state,
           o.confidentiality, o.assessment_mode, e.id, e.created_at, e.due_at,
           (SELECT max(x.created_at) FROM tema.stage_transitions x
             WHERE x.topic_id = o.id
               AND (x.from_stage_id IS DISTINCT FROM x.to_stage_id OR x.from_state IS DISTINCT FROM x.to_state)),
           greatest((SELECT max(x.created_at) FROM tema.stage_transitions x WHERE x.topic_id = o.id),
                    (SELECT max(m.created_at) FROM tema.meeting_marks m WHERE m.topic_id = o.id)),
           l.id, l.duration_value, l.duration_unit
      FROM open_topics o
      JOIN tema.stages st ON st.id = o.stage_id
      LEFT JOIN tema.escalations e ON e.id = o.open_escalation_id
      LEFT JOIN sla l ON l.company_id = o.company_id AND l.stage_id = o.stage_id
     ORDER BY o.id;
END $$;
COMMENT ON FUNCTION tema.dashboard_overdue(uuid) IS
  'Open topics of the company''s subtree up to the actor''s level, with their clocks and SLA entry: IDs, codes and times';
REVOKE ALL ON FUNCTION tema.dashboard_overdue(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tema.dashboard_overdue(uuid) TO tema_app;

-- migrate:down
DO $$ BEGIN
  RAISE EXCEPTION 'forward-only migration: restore from backup (docs/OPERATIONS.md)';
END $$;
