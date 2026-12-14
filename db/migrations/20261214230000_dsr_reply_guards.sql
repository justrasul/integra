-- migrate:up
-- The reply and the reason of a rights request, as the requester reads them (Stage 1, slice 1.3 review
-- fixes; docs/plans/stage-1.md slice 1.3 "Review fixes", docs/DATA_MODEL.md §7).
--
-- 1. content_texts_app_read, the reply part: the requester reads a reply only once it is sent, that is,
--    the text the closed request names (response_text_id, status answered or refused). Before, a reply
--    the protocol office wrote while the request was still open was readable by the requester at once.
--    The protocol office and the auditor role read the request's texts as before.
-- 2. content_texts_reply_sent, a constraint trigger deferred to commit: a reply is committed only with
--    its request closed and naming it (TX008). closeDsr writes the reply and closes the request in one
--    transaction (src/modules/access/dsr.ts), so it passes; a reply written and left behind fails at
--    commit, and so cannot block the one-original-per-field index for the real reply later.
-- 3. tema.own_refusal_reason_names(ids): the names of the refusal reasons the actor's own refused
--    requests name. The closing check (TD004 of 20261214180000) accepts a reason of the request's company
--    or of one of its parents, while rejection_reasons_app_read shows a person the reasons of the
--    holding-wide dictionary and of the companies they belong to and below: a reason of a parent company
--    was accepted and then hidden from the requester. This function closes that gap for exactly the
--    reasons of the actor's own refusals, so the reason of a refusal is always shown to its author.
--    Granted to tema_app; without an actor it returns nothing.
--
-- Errors (SQLSTATE): TX008 at commit, a reply whose request is still open or names another text.
--
-- Down path: restore from backup (forward-only).

-- ---------------------------------------------------------------------------------------------
-- 1. The requester reads the sent reply only
-- ---------------------------------------------------------------------------------------------
ALTER POLICY content_texts_app_read ON tema.content_texts
  USING ((owner_type = 'card'
          AND EXISTS (SELECT 1 FROM tema.topic_card_versions v WHERE v.id = content_texts.owner_id))
      OR (owner_type = 'dsr_response'
          AND EXISTS (SELECT 1 FROM tema.data_subject_requests r
                       WHERE r.id = content_texts.owner_id
                         AND (r.user_id IS DISTINCT FROM (SELECT tema.actor_id())
                              OR (r.response_text_id = content_texts.id
                                  AND r.status IN ('answered', 'refused'))))));

-- ---------------------------------------------------------------------------------------------
-- 2. A reply is committed with its request closed
-- ---------------------------------------------------------------------------------------------
CREATE FUNCTION tema.content_texts_reply_sent() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM tema.data_subject_requests r
                  WHERE r.id = NEW.owner_id AND r.response_text_id = NEW.id
                    AND r.status IN ('answered', 'refused')) THEN
    RAISE EXCEPTION 'a reply is committed with its request closed and naming it' USING ERRCODE = 'TX008';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION tema.content_texts_reply_sent() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER content_texts_reply_sent AFTER INSERT ON tema.content_texts
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (NEW.owner_type = 'dsr_response')
  EXECUTE FUNCTION tema.content_texts_reply_sent();
ALTER TABLE tema.content_texts ENABLE ALWAYS TRIGGER content_texts_reply_sent;

-- ---------------------------------------------------------------------------------------------
-- 3. The reasons of the actor's own refusals
-- ---------------------------------------------------------------------------------------------
CREATE FUNCTION tema.own_refusal_reason_names(p_ids uuid[])
RETURNS TABLE (id uuid, name_i18n jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT x.id, x.name_i18n
    FROM tema.rejection_reasons x
   WHERE x.id = ANY (p_ids)
     AND EXISTS (SELECT 1 FROM tema.data_subject_requests r
                  WHERE r.refusal_reason_id = x.id AND r.status = 'refused'
                    AND r.user_id = tema.actor_id())
$$;
COMMENT ON FUNCTION tema.own_refusal_reason_names(uuid[]) IS
  'Names of the refusal reasons that the actor''s own refused rights requests name, whatever company keeps the reason';
REVOKE ALL ON FUNCTION tema.own_refusal_reason_names(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tema.own_refusal_reason_names(uuid[]) TO tema_app;

-- migrate:down
DO $$ BEGIN
  RAISE EXCEPTION 'forward-only migration: restore from backup (docs/OPERATIONS.md)';
END $$;
