-- migrate:up
-- "Meeting held" marks on a topic (Stage 1, slice 1.5; docs/plans/stage-1.md §B.1 "tema.meeting_marks",
-- §C.2 `topic.mark_meeting`, §E.1, §F.0.1 `topic.meeting_marked`).
--
-- 1. tema.meeting_marks, insert-only: a curator or the top executive records that a meeting on the topic
--    was held on a date. A mark is bound to the topic and to the revision the person saw (topic_revision
--    must be the topic's current revision), names the role in which it was made, and is made in the
--    actor's own name. It does not move the topic: no revision, no transition. The dashboard reads the
--    newest mark as activity on the topic ("no update" overlay, 20261214232100).
--    No company_id column: like tema.decisions and tema.conflict_declarations, a mark belongs to its
--    topic, and its row-level security follows the topic's (skill db-migrations rule 3 is met through
--    the topic; DATA_MODEL §7 lists the table with its policies).
-- 2. Who may mark (§C.2, "visible topics"): tema.actor_topic_grants learns `topic.mark_meeting`: a
--    curator on a routed topic of the line they cover or of which they are the assigned curator (the
--    curator's read rule), the top executive on any topic they read (their level). tema.topic_rights
--    lists the action. src/modules/access/policy.ts carries the same relation (RELATIONS), and
--    tests/access-rls-parity.test.ts compares the two.
-- 3. tema.meeting_marks_guard (BEFORE INSERT, SECURITY DEFINER):
--      the mark is the actor's own (marked_by is the bound actor);
--      topic_revision is the topic's current revision;
--      the actor holds topic.mark_meeting on the topic in actor_role;
--      held_on is not after today and not before the day the topic was registered, both as local dates
--      in the time zone of the holding-wide settings in force (as tema.topic_year counts the year);
--      created_at is the database's time.
-- 4. The audit entry topic.meeting_marked (subject the topic, after.mark_id the mark, actor the marker)
--    is required in the same top-level transaction: tema.funnel_audit_written gains a meeting_marks
--    branch and a deferred constraint trigger (TJ001 at commit; 20261214231600, DL-F05 in part).
-- 5. Row-level security. tema_app reads the marks of the topics it sees, except on topics the actor
--    authored (the marker's role is staff information, §B.4), and inserts marks in the actor's own name
--    (column grants). marked_by is not readable by tema_app: screens show the role, never the person
--    (column SELECT grant without it; the planned fix of DL-F05 for the older tables, applied here from
--    the start). The worker has nothing on the table (§E.1). The auditor role reads it through the
--    audit log, not the table.
--
-- Errors (SQLSTATE):
--   TM001 a mark not in the actor's own name, or without an actor
--   TM002 a mark for a revision that is not the topic's current one
--   TM003 the actor may not mark a meeting on the topic in that role
--   TM004 a date after today or before the topic's registration day (local dates), or no time zone
--   TJ001 at commit: a mark without its audit entry from the same transaction
--
-- Down path: restore from backup (forward-only).

-- ---------------------------------------------------------------------------------------------
-- 1. The table
-- ---------------------------------------------------------------------------------------------

CREATE TABLE tema.meeting_marks (
  id              uuid PRIMARY KEY DEFAULT uuidv7(),
  topic_id        uuid NOT NULL REFERENCES tema.topics (id),
  topic_revision  integer NOT NULL CHECK (topic_revision >= 1),
  held_on         date NOT NULL,
  marked_by       uuid NOT NULL REFERENCES tema.users (id),
  actor_role      text NOT NULL CHECK (actor_role IN ('curator', 'top_executive')),
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX meeting_marks_topic_idx ON tema.meeting_marks (topic_id, created_at);
COMMENT ON TABLE tema.meeting_marks IS
  'Insert-only "meeting held" marks: a curator or the top executive, on the topic revision they saw';
COMMENT ON COLUMN tema.meeting_marks.held_on IS
  'The local date of the meeting (settings time zone): not after the day of marking, not before registration';
COMMENT ON COLUMN tema.meeting_marks.actor_role IS 'The role in which the mark was made (topic.mark_meeting)';
COMMENT ON COLUMN tema.meeting_marks.marked_by IS
  'The person who marked; not readable by tema_app (screens show actor_role)';

-- ---------------------------------------------------------------------------------------------
-- 2. Who may mark (SQL twin of policy.ts, §C.2)
-- ---------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION tema.actor_topic_grants(p_topic tema.topics, p_action text)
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
     -- Slice 1.5: "meeting held" on the topics the curator or the top executive reads.
     WHEN p_action = 'topic.mark_meeting' THEN r.curator_ok OR r.role_code = 'top_executive'
     ELSE false
   END
$$;
COMMENT ON FUNCTION tema.actor_topic_grants(tema.topics, text) IS
  'The actor''s staff roles (and their membership companies) that allow a topic action: the SQL twin of policy.ts §C.2';

CREATE OR REPLACE FUNCTION tema.topic_rights(p_topic_id uuid)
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
                           'topic.decide', 'topic.escalate', 'topic.mark_meeting'] LOOP
    RETURN QUERY
      SELECT a, g.role_code, CASE WHEN g.membership_company_id = t.company_id THEN 'company' ELSE 'subtree' END
        FROM tema.actor_topic_grants(t, a) g;
  END LOOP;
END $$;
COMMENT ON FUNCTION tema.topic_rights(uuid) IS
  'The topic actions the actor holds on a visible topic, per role, with the reach (company, subtree, own); nothing otherwise';

-- ---------------------------------------------------------------------------------------------
-- 3. The guard and the insert-only rule
-- ---------------------------------------------------------------------------------------------

CREATE FUNCTION tema.meeting_marks_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor  uuid := tema.actor_id();
  t        tema.topics;
  v_tz     text;
BEGIN
  IF v_actor IS NULL OR NEW.marked_by IS DISTINCT FROM v_actor THEN
    RAISE EXCEPTION 'a meeting is marked in the actor''s own name' USING ERRCODE = 'TM001';
  END IF;
  SELECT * INTO t FROM tema.topics WHERE id = NEW.topic_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'the topic does not exist' USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF NEW.topic_revision IS DISTINCT FROM t.revision THEN
    RAISE EXCEPTION 'a mark is for the topic''s current revision (%)', t.revision USING ERRCODE = 'TM002';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM tema.actor_topic_grants(t, 'topic.mark_meeting') g
                  WHERE g.role_code = NEW.actor_role) THEN
    RAISE EXCEPTION 'the actor may not mark a meeting on this topic in that role' USING ERRCODE = 'TM003';
  END IF;
  SELECT tema.setting(s.content, 'timeZone') #>> '{}' INTO v_tz FROM tema.effective_settings(NULL) s;
  IF v_tz IS NULL THEN
    RAISE EXCEPTION 'the settings in force have no time zone' USING ERRCODE = 'TM004';
  END IF;
  IF NEW.held_on > (now() AT TIME ZONE v_tz)::date
     OR NEW.held_on < (t.created_at AT TIME ZONE v_tz)::date THEN
    RAISE EXCEPTION 'a meeting is held between the topic''s registration day and today' USING ERRCODE = 'TM004';
  END IF;
  NEW.created_at := now();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION tema.meeting_marks_guard() FROM PUBLIC;
CREATE TRIGGER meeting_marks_guard BEFORE INSERT ON tema.meeting_marks
  FOR EACH ROW EXECUTE FUNCTION tema.meeting_marks_guard();
CREATE TRIGGER meeting_marks_insert_only BEFORE UPDATE OR DELETE ON tema.meeting_marks
  FOR EACH ROW EXECUTE FUNCTION tema.reject_change();
CREATE TRIGGER meeting_marks_no_truncate BEFORE TRUNCATE ON tema.meeting_marks
  FOR EACH STATEMENT EXECUTE FUNCTION tema.reject_change();
ALTER TABLE tema.meeting_marks ENABLE ALWAYS TRIGGER meeting_marks_guard;
ALTER TABLE tema.meeting_marks ENABLE ALWAYS TRIGGER meeting_marks_insert_only;
ALTER TABLE tema.meeting_marks ENABLE ALWAYS TRIGGER meeting_marks_no_truncate;

-- ---------------------------------------------------------------------------------------------
-- 4. The audit entry in the same transaction
-- ---------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION tema.funnel_audit_written() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_action        text;
  v_subject_type  text;
  v_subject       text;
  v_topic         uuid;
  v_revision      text;
  v_actor         uuid;
  v_mark          text;
BEGIN
  IF TG_TABLE_NAME = 'stage_transitions' THEN
    v_action := CASE NEW.action
                  WHEN 'route' THEN 'topic.routed'
                  WHEN 'reroute' THEN 'topic.rerouted'
                  WHEN 'take' THEN 'topic.taken'
                  WHEN 'rework' THEN 'topic.returned'
                  WHEN 'reject' THEN 'topic.rejected'
                  WHEN 'escalate' THEN 'topic.escalated'
                  WHEN 'resubmit' THEN 'topic.resubmitted'
                  WHEN 'resubmit_reroute' THEN 'topic.resubmitted'
                END;
    v_subject_type := 'topic';
    v_subject := NEW.topic_id::text;
    v_topic := NEW.topic_id;
    v_revision := NEW.revision::text;
    v_actor := NEW.actor_id;
  ELSIF TG_TABLE_NAME = 'conflict_declarations' THEN
    v_action := 'conflict.declared';
    v_subject_type := 'conflict_declaration';
    v_subject := NEW.id::text;
    v_topic := NEW.topic_id;
    v_actor := NEW.user_id;
  ELSIF TG_TABLE_NAME = 'escalation_resolutions' THEN
    v_action := 'topic.escalation_resolved';
    v_subject_type := 'escalation';
    v_subject := NEW.escalation_id::text;
    SELECT e.topic_id INTO v_topic FROM tema.escalations e WHERE e.id = NEW.escalation_id;
    SELECT d.decided_by INTO v_actor FROM tema.decisions d WHERE d.id = NEW.decision_id;
  ELSIF TG_TABLE_NAME = 'content_texts' THEN
    v_action := 'content.canonical_written';
    v_subject_type := 'content_text';
    v_subject := NEW.id::text;
    SELECT v.topic_id INTO v_topic FROM tema.topic_card_versions v WHERE v.id = NEW.owner_id;
    v_actor := NEW.created_by;
  ELSIF TG_TABLE_NAME = 'meeting_marks' THEN
    -- Slice 1.5: the entry names the mark (after.mark_id), so two marks of one transaction need two entries.
    v_action := 'topic.meeting_marked';
    v_subject_type := 'topic';
    v_subject := NEW.topic_id::text;
    v_topic := NEW.topic_id;
    v_actor := NEW.marked_by;
    v_mark := NEW.id::text;
  END IF;
  IF v_action IS NULL OR v_topic IS NULL
     OR NOT EXISTS (
       SELECT 1 FROM audit.entries e
        WHERE e.after ? 'topic_id' AND (e.after ->> 'topic_id') = v_topic::text
          AND e.action = v_action
          AND e.subject_type = v_subject_type AND e.subject_id = v_subject
          AND (v_revision IS NULL OR (e.after ->> 'revision') = v_revision)
          AND (v_mark IS NULL OR (e.after ->> 'mark_id') = v_mark)
          AND e.actor_id IS NOT DISTINCT FROM v_actor
          AND e.xmin = pg_current_xact_id()::xid) THEN
    RAISE EXCEPTION 'a funnel change (%) is committed only with its audit entry % in the same transaction',
      TG_TABLE_NAME, coalesce(v_action, '?') USING ERRCODE = 'TJ001';
  END IF;
  RETURN NULL;
END $$;
COMMENT ON FUNCTION tema.funnel_audit_written() IS
  'At commit: a topic move, conflict declaration, escalation resolution, human canonical text or meeting mark has its audit entry from the same transaction (TJ001)';

CREATE CONSTRAINT TRIGGER meeting_marks_audit_written AFTER INSERT ON tema.meeting_marks
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION tema.funnel_audit_written();
ALTER TABLE tema.meeting_marks ENABLE ALWAYS TRIGGER meeting_marks_audit_written;

-- ---------------------------------------------------------------------------------------------
-- 5. Row-level security and grants
-- ---------------------------------------------------------------------------------------------

ALTER TABLE tema.meeting_marks ENABLE ROW LEVEL SECURITY;
CREATE POLICY meeting_marks_app_read ON tema.meeting_marks FOR SELECT TO tema_app
  USING (EXISTS (SELECT 1 FROM tema.topics t
                  WHERE t.id = meeting_marks.topic_id AND t.author_id <> (SELECT tema.actor_id())));
CREATE POLICY meeting_marks_app_insert ON tema.meeting_marks FOR INSERT TO tema_app
  WITH CHECK (marked_by = (SELECT tema.actor_id()));
GRANT SELECT (id, topic_id, topic_revision, held_on, actor_role, created_at) ON tema.meeting_marks TO tema_app;
GRANT INSERT (id, topic_id, topic_revision, held_on, marked_by, actor_role) ON tema.meeting_marks TO tema_app;

-- migrate:down
DO $$ BEGIN
  RAISE EXCEPTION 'forward-only migration: restore from backup (docs/OPERATIONS.md)';
END $$;
