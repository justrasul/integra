-- migrate:up
-- Registration in the database: what a topic and its card are made from (Stage 1, slice 1.3 review
-- fixes; docs/plans/stage-1.md slice 1.3 "Review fixes", docs/DATA_MODEL.md §7). Replaces three
-- functions of 20261214170000_topics.sql and 20261214180000_content_texts.sql and adds one trigger; no
-- table, column, policy or grant changes.
--
-- 1. tema.topics_register, after its existing checks: the author's live personal-data consent at the
--    current wording (TT019, tema.author_consent_live of 20261214210000); the submission has text, at
--    least one segment (TT022); the topic's original_language and language_source are those of the
--    submission's latest card draft, which must have them (TT021). Before, the insert took any language.
-- 2. tema.topic_card_versions_insert: a topic has one card version, written with it (TT018), until
--    slice 1.4's resubmission adds later versions and replaces this function; the version comes from
--    the submission's latest draft revision, and its fields are exactly that draft's structured fields,
--    the draft's fields without the six free-text keys (TT016). Before, a version could name an older
--    draft, carry any structured values, and be added after registration.
-- 3. tema.content_texts_guard, card originals: written in the transaction that wrote the card version
--    (its xmin is the current transaction; card versions are insert-only, so xmin stays the inserting
--    one), and equal to the version's draft field (`timeline` is the draft's `timeline_text`) (TX007).
--    Before, the author could add a card text in any later transaction. The reply part is unchanged.
-- 4. tema.topics_no_ai_assessment: assessment_mode `ai` is refused (TT023) until real scoring exists:
--    slice 1.7 (Tema-meter) drops this trigger in the migration that lets the worker record a score.
--    Before, the worker could set `ai` with no score and no reason.
--
-- Errors (SQLSTATE):
--   TT016 (wider) a card version from a draft that is not the latest revision, or with other fields
--   TT018 a second card version of a topic
--   TT019 registration without the author's live personal-data consent
--   TT021 a topic language other than the latest draft's, or a draft without one
--   TT022 a topic for a submission without text
--   TT023 assessment mode ai before scoring exists
--   TX007 a card original outside the registering transaction, or other than the confirmed draft's text
--
-- Down path: restore from backup (forward-only).

-- ---------------------------------------------------------------------------------------------
-- 1. Registration
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION tema.topics_register() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  s       tema.submissions;
  d       tema.card_drafts;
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
  IF NOT tema.author_consent_live(s.author_id) THEN
    RAISE EXCEPTION 'the author''s personal-data consent at the current wording is not live' USING ERRCODE = 'TT019';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM tema.content_segments g WHERE g.submission_id = s.id) THEN
    RAISE EXCEPTION 'a topic is registered from a submission with text' USING ERRCODE = 'TT022';
  END IF;
  SELECT * INTO d FROM tema.card_drafts x WHERE x.submission_id = s.id ORDER BY x.revision DESC LIMIT 1;
  IF NOT FOUND OR d.language IS NULL OR d.language_source IS NULL
     OR NEW.original_language IS DISTINCT FROM d.language
     OR NEW.language_source IS DISTINCT FROM d.language_source THEN
    RAISE EXCEPTION 'a topic takes the language of the submission''s latest card draft' USING ERRCODE = 'TT021';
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

-- ---------------------------------------------------------------------------------------------
-- 2. Card versions
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION tema.topic_card_versions_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  t  tema.topics;
  d  tema.card_drafts;
BEGIN
  SELECT * INTO t FROM tema.topics WHERE id = NEW.topic_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'the topic does not exist' USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF tema.actor_id() IS DISTINCT FROM t.author_id THEN
    RAISE EXCEPTION 'a card version is written by the topic''s author' USING ERRCODE = 'TT015';
  END IF;
  IF EXISTS (SELECT 1 FROM tema.topic_card_versions v WHERE v.topic_id = NEW.topic_id) THEN
    -- Slice 1.4 (resubmission) replaces this function to allow the next version with its transition.
    RAISE EXCEPTION 'a topic has one card version, written at registration' USING ERRCODE = 'TT018';
  END IF;
  SELECT * INTO d FROM tema.card_drafts x WHERE x.submission_id = t.submission_id ORDER BY x.revision DESC LIMIT 1;
  IF NOT FOUND OR d.id IS DISTINCT FROM NEW.card_draft_id THEN
    RAISE EXCEPTION 'a card version comes from the latest draft of the topic''s submission' USING ERRCODE = 'TT016';
  END IF;
  IF NEW.fields IS DISTINCT FROM
     (d.fields - ARRAY['title', 'summary', 'counterparty', 'ask', 'timeline_text', 'author_brings']) THEN
    RAISE EXCEPTION 'a card version carries the structured fields of its draft' USING ERRCODE = 'TT016';
  END IF;
  IF jsonb_typeof(NEW.fields -> 'confidentiality') = 'number'
     AND (NEW.fields ->> 'confidentiality')::smallint <> t.confidentiality THEN
    RAISE EXCEPTION 'a card version keeps the topic''s level' USING ERRCODE = 'TT016';
  END IF;
  NEW.version := 1;
  NEW.created_by := t.author_id;
  NEW.created_at := now();
  RETURN NEW;
END $$;

-- ---------------------------------------------------------------------------------------------
-- 3. Card texts: only the confirmed draft's, only at registration
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION tema.content_texts_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor   uuid := tema.actor_id();
  r         tema.data_subject_requests;
  v_author  uuid;
  v_lang    text;
  v_xmin    xid;
  v_draft   jsonb;
BEGIN
  IF NEW.owner_type = 'segment' AND NEW.is_original THEN
    RAISE EXCEPTION 'a segment is its own original; its texts are translations' USING ERRCODE = 'TX001';
  END IF;
  IF NEW.engine IN ('machine', 'sample') OR NEW.owner_type IN ('decision', 'conflict_note') THEN
    -- tema.llm_calls (slice 1.6) and tema.decisions, tema.conflict_declarations (slice 1.4) do not exist yet.
    RAISE EXCEPTION 'owner type % or engine % is not accepted yet', NEW.owner_type, NEW.engine USING ERRCODE = 'TX002';
  END IF;
  IF NEW.owner_type = 'card' THEN
    IF NEW.field NOT IN ('title', 'summary', 'ask', 'counterparty', 'author_brings', 'timeline') THEN
      RAISE EXCEPTION 'a card has no field %', NEW.field USING ERRCODE = 'TX003';
    END IF;
    SELECT tp.author_id, tp.original_language, v.xmin, cd.fields INTO v_author, v_lang, v_xmin, v_draft
      FROM tema.topic_card_versions v
      JOIN tema.topics tp ON tp.id = v.topic_id
      JOIN tema.card_drafts cd ON cd.id = v.card_draft_id
     WHERE v.id = NEW.owner_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'the card version does not exist' USING ERRCODE = 'TX003';
    END IF;
    IF NEW.is_original THEN
      IF v_actor IS NULL OR v_actor <> v_author THEN
        RAISE EXCEPTION 'the original card text is the topic''s author''s' USING ERRCODE = 'TX004';
      END IF;
      IF NEW.locale <> v_lang THEN
        RAISE EXCEPTION 'the original card text is in the topic''s original language' USING ERRCODE = 'TX005';
      END IF;
      IF v_xmin IS DISTINCT FROM pg_current_xact_id()::xid
         OR NEW.text IS DISTINCT FROM
            v_draft ->> (CASE NEW.field WHEN 'timeline' THEN 'timeline_text' ELSE NEW.field END) THEN
        RAISE EXCEPTION 'an original card text is the confirmed draft''s, written at registration' USING ERRCODE = 'TX007';
      END IF;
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

-- ---------------------------------------------------------------------------------------------
-- 4. No AI assessment before scoring exists
-- ---------------------------------------------------------------------------------------------
CREATE FUNCTION tema.topics_no_ai_assessment() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'assessment mode ai needs a score; scoring arrives with slice 1.7' USING ERRCODE = 'TT023';
END $$;
REVOKE ALL ON FUNCTION tema.topics_no_ai_assessment() FROM PUBLIC;
COMMENT ON FUNCTION tema.topics_no_ai_assessment() IS
  'Until slice 1.7: refuses assessment mode ai, which needs a recorded score (TT023)';
CREATE TRIGGER topics_no_ai_assessment BEFORE INSERT OR UPDATE ON tema.topics
  FOR EACH ROW WHEN (NEW.assessment_mode = 'ai') EXECUTE FUNCTION tema.topics_no_ai_assessment();
ALTER TABLE tema.topics ENABLE ALWAYS TRIGGER topics_no_ai_assessment;

-- migrate:down
DO $$ BEGIN
  RAISE EXCEPTION 'forward-only migration: restore from backup (docs/OPERATIONS.md)';
END $$;
