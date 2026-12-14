-- migrate:up
-- The human funnel's changes commit only with their audit entries (Stage 1, slice 1.4 review fixes;
-- product invariant "every state-changing action writes to the audit log in the same transaction";
-- docs/plans/stage-1.md §F.0.1, slice 1.4 "Audit actions" and "Review fixes"; skill audit-log rule 1;
-- docs/security/stage-0-check.md DL-F05, "the database does not require an audit entry").
--
-- tema.route_topic, tema.decide_topic and tema.resubmit_topic move a topic, and tema_app inserts conflict
-- declarations and human canonical texts; the application appends the matching entry after the call, in
-- the same transaction (src/modules/routing/confirm.ts, src/modules/pipeline/*.ts). Nothing in the
-- database tied the two together: a tema_app session that called a mover and committed changed the topic
-- with no decision-lane entry.
--
-- tema.funnel_audit_written(), a constraint trigger deferred to commit on four tables, requires the entry
-- the application writes, appended by the same top-level transaction (its xmin is the current
-- transaction ID, as the TX007, TT024 and TT028 checks compare; the domain uses no savepoints):
--   tema.stage_transitions, actions route, reroute, take, rework, reject, escalate, resubmit and
--     resubmit_reroute: topic.routed, topic.rerouted, topic.taken, topic.returned, topic.rejected,
--     topic.escalated, topic.resubmitted; subject the topic, after.revision the transition's revision,
--     actor the transition's actor;
--   tema.conflict_declarations: conflict.declared; subject the declaration, actor the declarer;
--   tema.escalation_resolutions: topic.escalation_resolved; subject the escalation, actor the decider;
--   tema.content_texts, a person's canonical text (engine human): content.canonical_written; subject
--     the text, actor its writer.
-- Each lookup goes through the partial expression index on after ->> 'topic_id' (20261214190000).
-- The registration, assessment and proposal entries of slice 1.3 and the worker are not covered here
-- (left for the security fix round, DL-F05); nor is an entry with a wrong body: the TypeScript builders
-- of src/modules/audit/bodies.ts stay the single source of the body.
--
-- Errors (SQLSTATE): TJ001 at commit, a funnel change without its audit entry in the same transaction.
--
-- Down path: restore from backup (forward-only).

CREATE FUNCTION tema.funnel_audit_written() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_action        text;
  v_subject_type  text;
  v_subject       text;
  v_topic         uuid;
  v_revision      text;
  v_actor         uuid;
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
  END IF;
  IF v_action IS NULL OR v_topic IS NULL
     OR NOT EXISTS (
       SELECT 1 FROM audit.entries e
        WHERE e.after ? 'topic_id' AND (e.after ->> 'topic_id') = v_topic::text
          AND e.action = v_action
          AND e.subject_type = v_subject_type AND e.subject_id = v_subject
          AND (v_revision IS NULL OR (e.after ->> 'revision') = v_revision)
          AND e.actor_id IS NOT DISTINCT FROM v_actor
          AND e.xmin = pg_current_xact_id()::xid) THEN
    RAISE EXCEPTION 'a funnel change (%) is committed only with its audit entry % in the same transaction',
      TG_TABLE_NAME, coalesce(v_action, '?') USING ERRCODE = 'TJ001';
  END IF;
  RETURN NULL;
END $$;
COMMENT ON FUNCTION tema.funnel_audit_written() IS
  'At commit: a topic move, conflict declaration, escalation resolution or human canonical text has its audit entry from the same transaction (TJ001)';
REVOKE ALL ON FUNCTION tema.funnel_audit_written() FROM PUBLIC;

CREATE CONSTRAINT TRIGGER stage_transitions_audit_written AFTER INSERT ON tema.stage_transitions
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (NEW.action IN ('route', 'reroute', 'take', 'rework', 'reject', 'escalate', 'resubmit',
                                    'resubmit_reroute'))
  EXECUTE FUNCTION tema.funnel_audit_written();
ALTER TABLE tema.stage_transitions ENABLE ALWAYS TRIGGER stage_transitions_audit_written;

CREATE CONSTRAINT TRIGGER conflict_declarations_audit_written AFTER INSERT ON tema.conflict_declarations
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION tema.funnel_audit_written();
ALTER TABLE tema.conflict_declarations ENABLE ALWAYS TRIGGER conflict_declarations_audit_written;

CREATE CONSTRAINT TRIGGER escalation_resolutions_audit_written AFTER INSERT ON tema.escalation_resolutions
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION tema.funnel_audit_written();
ALTER TABLE tema.escalation_resolutions ENABLE ALWAYS TRIGGER escalation_resolutions_audit_written;

CREATE CONSTRAINT TRIGGER content_texts_canonical_audit_written AFTER INSERT ON tema.content_texts
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (NEW.owner_type = 'card' AND NEW.is_canonical AND NEW.engine = 'human')
  EXECUTE FUNCTION tema.funnel_audit_written();
ALTER TABLE tema.content_texts ENABLE ALWAYS TRIGGER content_texts_canonical_audit_written;

-- migrate:down
DO $$ BEGIN
  RAISE EXCEPTION 'forward-only migration: restore from backup (docs/OPERATIONS.md)';
END $$;
