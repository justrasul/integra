-- migrate:up
-- The author's result and the author's language on the staff view (Stage 1, slice 1.4 review fixes;
-- docs/plans/stage-1.md slice 1.4 "Rules" and "Review fixes", §B.4, §C.2, §I).
--
-- 1. tema.author_topic_decisions (replaced, same signature and grants): an escalation's comment is the
--    curator's note to the top executive (the form labels it so), not words to the author. The author
--    still sees that the topic was escalated, when and by which role, but its comment_texts are an empty
--    array. Every other decision keeps its comment: a rejection always returns its reason and comment,
--    also after the reason is hidden or deactivated (unchanged). Before, the escalation's comment was
--    returned to the author and shown in the cabinet.
-- 2. tema.topic_author_locale(topic): the author's preferred interface locale (tema.users.locale), a
--    code, for a person who sees the topic (tema.topic_visible_to_actor). The curator's preview of the
--    author's result renders in it ("the curator form shows the author's preferred locale as a hint",
--    §I), so the preview is what the author reads. No name, no ID; TL002 when the topic is not visible.
--
-- Errors (SQLSTATE): TL002 the topic does not exist or is not visible to the actor (as before).
--
-- Down path: restore from backup (forward-only).

-- ---------------------------------------------------------------------------------------------
-- 1. The author's result: no escalation note
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION tema.author_topic_decisions(p_topic_id uuid)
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
         CASE WHEN d.kind = 'escalate' THEN '[]'::jsonb
              ELSE coalesce((SELECT jsonb_agg(jsonb_build_object('text_id', x.id, 'locale', x.locale,
                                                                 'text', x.text, 'engine', x.engine,
                                                                 'is_original', x.is_original)
                                              ORDER BY x.is_original DESC, x.locale, x.id)
                               FROM tema.content_texts x
                              WHERE x.owner_type = 'decision' AND x.owner_id = d.id AND x.field = 'comment'),
                            '[]'::jsonb)
         END
    FROM tema.decisions d
    LEFT JOIN tema.rejection_reasons rr ON rr.id = d.rejection_reason_id
   WHERE d.topic_id = p_topic_id
   ORDER BY d.topic_revision;
END $$;
COMMENT ON FUNCTION tema.author_topic_decisions(uuid) IS
  'The author''s own topic: each decision''s kind, time, decider role code, reason (ID and name_i18n, whatever its state) and comment texts; an escalation''s note to the top executive is not returned';

-- ---------------------------------------------------------------------------------------------
-- 2. The author's preferred locale, for the preview of the result
-- ---------------------------------------------------------------------------------------------
CREATE FUNCTION tema.topic_author_locale(p_topic_id uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  t  tema.topics;
  v  text;
BEGIN
  SELECT * INTO t FROM tema.topics x WHERE x.id = p_topic_id;
  IF NOT FOUND OR NOT tema.topic_visible_to_actor(t) THEN
    RAISE EXCEPTION 'the topic is not visible to the actor' USING ERRCODE = 'TL002';
  END IF;
  SELECT u.locale INTO v FROM tema.users u WHERE u.id = t.author_id;
  RETURN v;
END $$;
COMMENT ON FUNCTION tema.topic_author_locale(uuid) IS
  'The topic author''s preferred interface locale (a code), for a person who sees the topic; no identity';
REVOKE ALL ON FUNCTION tema.topic_author_locale(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tema.topic_author_locale(uuid) TO tema_app;

-- migrate:down
DO $$ BEGIN
  RAISE EXCEPTION 'forward-only migration: restore from backup (docs/OPERATIONS.md)';
END $$;
