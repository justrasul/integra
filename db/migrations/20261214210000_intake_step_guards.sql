-- migrate:up
-- The intake steps in the database: consent at every step, confirmation only from
-- awaiting_confirmation, one answer per clarifying question (Stage 1, slice 1.3 review fixes;
-- docs/plans/stage-1.md slice 1.3 "Review fixes", docs/DATA_MODEL.md §7). Replaces three functions of
-- 20261214160000_intake.sql; no table, column, policy or grant changes.
--
-- 1. tema.author_consent_live(user): true when the person's latest personal-data consent at the current
--    wording is given and not withdrawn (the row tema.live_consents and tema.consent_is_current read).
--    It takes the person's consent lock first (tema.lock_consents), so a withdrawal running at the same
--    moment waits for the step to commit, or the step waits for the withdrawal and sees it. Unlike
--    tema.consent_is_current it needs no actor: the worker's steps of later slices check the author too.
--    Not granted to any role: only the SECURITY DEFINER triggers below call it.
-- 2. tema.submissions_forward_only: a submission is confirmed only from awaiting_confirmation (before,
--    any open state could jump to confirmed); every move forward to processing, awaiting_clarification,
--    awaiting_confirmation or confirmed needs the author's live consent (TS003). Abandoning and failing
--    need none: a person who withdrew may still close a submission.
-- 3. tema.content_segments_insert: under the submission's row lock, the author's live consent (TS003);
--    an answer segment names an unanswered question that has no answer segment yet (TS011). Before, one
--    question took any number of answer segments.
-- 4. tema.card_drafts_insert: the author's live consent (TS003), checked under the row lock it already
--    takes.
--
-- The intake module checks the same consent first in every step (src/modules/intake/shared.ts
-- lockOwnSubmission) and answers with catalog codes; these checks hold for any writer.
--
-- Errors (SQLSTATE), new uses of existing codes:
--   TS003 the author's personal-data consent at the current wording is not live (a state move forward,
--         a segment, a draft)
--   TS005 confirmed from a state other than awaiting_confirmation
--   TS011 a second answer segment for a question, or one for an answered question
--
-- Down path: restore from backup (forward-only).

-- ---------------------------------------------------------------------------------------------
-- 1. The author's live consent
-- ---------------------------------------------------------------------------------------------
CREATE FUNCTION tema.author_consent_live(p_user_id uuid) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF p_user_id IS NULL THEN
    RETURN false;
  END IF;
  PERFORM tema.lock_consents(p_user_id);
  RETURN EXISTS (
    SELECT 1
      FROM (SELECT k.granted, k.withdrawn_at
              FROM tema.consents k
             WHERE k.user_id = p_user_id AND k.purpose = 'personal_data'
               AND k.text_version = tema.current_consent_text_version()
             ORDER BY k.given_at DESC, k.id DESC
             LIMIT 1) latest
     WHERE latest.granted AND latest.withdrawn_at IS NULL);
END $$;
COMMENT ON FUNCTION tema.author_consent_live(uuid) IS
  'The person''s latest personal-data consent at the current wording is given and not withdrawn; takes the person''s consent lock. For the intake and registration triggers only';
REVOKE ALL ON FUNCTION tema.author_consent_live(uuid) FROM PUBLIC;

-- ---------------------------------------------------------------------------------------------
-- 2. Submissions: forward only, confirmed from awaiting_confirmation, consent on every move forward
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION tema.submissions_forward_only() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a submission is never deleted' USING ERRCODE = 'TS005';
  END IF;
  IF OLD.state IN ('confirmed', 'abandoned', 'failed') THEN
    RAISE EXCEPTION 'a confirmed, abandoned or failed submission does not change' USING ERRCODE = 'TS005';
  END IF;
  IF (to_jsonb(NEW) - ARRAY['state', 'proposed_company_id', 'confirmed_at'])
     IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['state', 'proposed_company_id', 'confirmed_at']) THEN
    RAISE EXCEPTION 'only the state and the proposed company of a submission change' USING ERRCODE = 'TS005';
  END IF;
  IF NEW.state IS DISTINCT FROM OLD.state AND NOT (
       (OLD.state = 'draft' AND NEW.state = 'processing')
    OR (OLD.state = 'processing' AND NEW.state IN ('awaiting_clarification', 'awaiting_confirmation'))
    OR (OLD.state = 'awaiting_clarification' AND NEW.state = 'awaiting_confirmation')
    OR (OLD.state = 'awaiting_confirmation' AND NEW.state = 'confirmed')
    OR NEW.state IN ('abandoned', 'failed')) THEN
    RAISE EXCEPTION 'submission state % cannot follow %', NEW.state, OLD.state USING ERRCODE = 'TS005';
  END IF;
  IF NEW.proposed_company_id IS DISTINCT FROM OLD.proposed_company_id AND NEW.proposed_company_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM tema.companies c WHERE c.id = NEW.proposed_company_id AND c.active) THEN
    RAISE EXCEPTION 'the proposed company is inactive' USING ERRCODE = 'TS006';
  END IF;
  IF NEW.state = 'confirmed' AND tema.actor_id() IS DISTINCT FROM OLD.author_id THEN
    RAISE EXCEPTION 'only the author confirms a submission' USING ERRCODE = 'TS001';
  END IF;
  IF NEW.state IS DISTINCT FROM OLD.state AND NEW.state NOT IN ('abandoned', 'failed')
     AND NOT tema.author_consent_live(OLD.author_id) THEN
    RAISE EXCEPTION 'the author''s personal-data consent at the current wording is not live' USING ERRCODE = 'TS003';
  END IF;
  IF NEW.state = 'confirmed' THEN
    NEW.confirmed_at := now();
  ELSE
    NEW.confirmed_at := NULL;
  END IF;
  RETURN NEW;
END $$;

-- ---------------------------------------------------------------------------------------------
-- 3. Content segments: consent, and one answer per question
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION tema.content_segments_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_author    uuid;
  v_answered  uuid;
BEGIN
  -- The row lock serialises the segments of one submission, so two answers to one question cannot both
  -- find it unanswered.
  SELECT s.author_id INTO v_author FROM tema.submissions s
   WHERE s.id = NEW.submission_id AND s.state NOT IN ('confirmed', 'abandoned', 'failed')
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'text is added only to an open submission' USING ERRCODE = 'TS007';
  END IF;
  IF NEW.source_kind IN ('transcript', 'document') THEN
    -- Their source tables arrive with slices 1.8/1.9 (documents) and 1.11 (transcripts), which replace this function.
    RAISE EXCEPTION 'source kind % is not accepted yet', NEW.source_kind USING ERRCODE = 'TS008';
  END IF;
  IF NOT tema.author_consent_live(v_author) THEN
    RAISE EXCEPTION 'the author''s personal-data consent at the current wording is not live' USING ERRCODE = 'TS003';
  END IF;
  IF NEW.source_kind = 'clarification' THEN
    SELECT q.answer_segment_id INTO v_answered FROM tema.clarifying_questions q
     WHERE q.id = NEW.source_id AND q.submission_id = NEW.submission_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'an answer names a clarifying question of the same submission' USING ERRCODE = 'TS008';
    END IF;
    IF v_answered IS NOT NULL
       OR EXISTS (SELECT 1 FROM tema.content_segments g
                   WHERE g.submission_id = NEW.submission_id AND g.source_kind = 'clarification'
                     AND g.source_id = NEW.source_id) THEN
      RAISE EXCEPTION 'a question takes one answer segment' USING ERRCODE = 'TS011';
    END IF;
  END IF;
  NEW.text_sha256 := encode(sha256(convert_to(NEW.text, 'UTF8')), 'hex');
  NEW.created_at := now();
  RETURN NEW;
END $$;

-- ---------------------------------------------------------------------------------------------
-- 4. Card drafts: consent
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION tema.card_drafts_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_author  uuid;
  v_next    integer;
BEGIN
  SELECT s.author_id INTO v_author FROM tema.submissions s
   WHERE s.id = NEW.submission_id AND s.state NOT IN ('confirmed', 'abandoned', 'failed')
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'a card draft is added only to an open submission' USING ERRCODE = 'TS007';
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

-- migrate:down
DO $$ BEGIN
  RAISE EXCEPTION 'forward-only migration: restore from backup (docs/OPERATIONS.md)';
END $$;
