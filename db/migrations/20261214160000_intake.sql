-- migrate:up
-- Intake: submissions, their content segments, card drafts and clarifying questions (Stage 1, slice 1.3;
-- docs/plans/stage-1.md §B.1 "Intake", §E.1).
--
-- A submission is the author's proposal before it becomes a topic. The author types text (segments of
-- source kind `typed`), the rules prefill a card draft, the author answers at most the configured number
-- of clarifying questions (an answer is a segment of source kind `clarification`) and confirms. The
-- confirmation is the topic's registration (20261214170000_topics.sql).
--
-- 1. tema.submissions. Forward-only state. C3 never reaches the table (CHECK 1..2); C2 only while
--    intake.acceptHigherLevelsManualOnly is on for the submission company, and only up to the author's
--    own level (the author membership's max_confidentiality). manual_only is derived on insert, never
--    sent: true for C2, and true while the author's live AI choice is not `granted`. company_id is the
--    company of one of the author's active author memberships. tema.submissions_consent_guard (insert):
--    the personal-data consent named is the author's latest, at the current wording, given and not
--    withdrawn (tema.consent_is_current; a person on an older wording re-accepts first, slice 1.2).
-- 2. tema.content_segments. Insert-only. The text and its SHA-256 (computed by the database); the
--    locator (tema.is_locator, the source kinds of src/platform/locator.ts) must fit the source kind.
--    Sources document (attachments of slice 1.8, extracted from slice 1.9) and transcript (slice 1.11)
--    arrive with their tables and are refused until then; a clarification segment names a question of
--    the same submission.
-- 3. tema.card_drafts. Insert-only; an edit is the next revision. Fields are checked by
--    tema.is_card_fields (the same rules as cardFieldsSchema, src/modules/pipeline/card-fields.ts).
--    Origin `ai` needs tema.llm_calls (slice 1.6) and is refused until then.
-- 4. tema.clarifying_questions. Insert, plus a one-time answer. The insert trigger takes the
--    submission's row lock, numbers the question and refuses it past intake.maxClarifyingQuestions of
--    the settings in force for the submission company, read through tema.setting(): a missing key, a
--    stored v1 row without it, or no settings at all mean zero questions, never "no limit".
--
-- Row-level security (enabled, not forced, as on every table): the author reads and writes their own;
-- the protocol office reads submission metadata in its company scope up to its level; staff read
-- segments once the topic is visible to them (policy added by 20261214170000_topics.sql). The worker
-- (tema_worker) gets the lines of §E.1.
--
-- Errors (SQLSTATE):
--   TS001 the actor is not the submission's author (create, confirm, an author draft)
--   TS002 the submission company is not one of the author's active author memberships
--   TS003 the personal-data consent is not the author's current one (tema.submissions_consent_guard)
--   TS004 a confidentiality level the settings or the author's level do not allow
--   TS005 a submission change outside the forward-only rules, or a delete
--   TS006 a company named is inactive
--   TS007 a segment, draft, question or answer for a submission that is confirmed, abandoned or failed
--   TS008 a source that does not fit: a segment's source, a draft's field source, an answer segment
--   TS009 a draft that is not the next revision, or whose origin is not allowed
--   TS010 a clarifying question past the limit
--   TS011 a question answered twice, or another column changed
--
-- Down path: restore from backup (forward-only).

-- ---------------------------------------------------------------------------------------------
-- Value checks shared with TypeScript
-- ---------------------------------------------------------------------------------------------

-- A source locator as src/platform/locator.ts (locatorSchema, SOURCE_LOCATOR_KINDS) defines it: the
-- kinds a content segment may carry, with exactly their keys. content_text and eval_case are never
-- stored in content_segments.
CREATE FUNCTION tema.is_locator(p jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog AS $$
DECLARE
  ordinal_re constant text := '^[1-9][0-9]{0,6}$';
  millis_re  constant text := '^(0|[1-9][0-9]{0,7})$';
  v          jsonb;
BEGIN
  IF p IS NULL OR jsonb_typeof(p) <> 'object' OR jsonb_typeof(p -> 'kind') IS DISTINCT FROM 'string' THEN
    RETURN false;
  END IF;
  CASE p ->> 'kind'
    WHEN 'typed' THEN
      RETURN (p - ARRAY['kind', 'paragraph']) = '{}'::jsonb
         AND jsonb_typeof(p -> 'paragraph') = 'number' AND (p ->> 'paragraph') ~ ordinal_re
         AND (p ->> 'paragraph')::integer <= 1000000;
    WHEN 'audio' THEN
      RETURN (p - ARRAY['kind', 'startMs', 'endMs']) = '{}'::jsonb
         AND jsonb_typeof(p -> 'startMs') = 'number' AND (p ->> 'startMs') ~ millis_re
         AND jsonb_typeof(p -> 'endMs') = 'number' AND (p ->> 'endMs') ~ millis_re
         AND (p ->> 'startMs')::integer <= 86400000 AND (p ->> 'endMs')::integer <= 86400000
         AND (p ->> 'endMs')::integer >= (p ->> 'startMs')::integer;
    WHEN 'pdf_page' THEN
      RETURN (p - ARRAY['kind', 'page', 'ocr']) = '{}'::jsonb
         AND jsonb_typeof(p -> 'page') = 'number' AND (p ->> 'page') ~ ordinal_re
         AND (p ->> 'page')::integer <= 1000000
         AND (NOT p ? 'ocr' OR p -> 'ocr' = 'true'::jsonb);
    WHEN 'slide' THEN
      RETURN (p - ARRAY['kind', 'slide']) = '{}'::jsonb
         AND jsonb_typeof(p -> 'slide') = 'number' AND (p ->> 'slide') ~ ordinal_re
         AND (p ->> 'slide')::integer <= 1000000;
    WHEN 'docx_page_rendered' THEN
      IF (p - ARRAY['kind', 'page', 'headingPath']) <> '{}'::jsonb
         OR jsonb_typeof(p -> 'page') IS DISTINCT FROM 'number' OR (p ->> 'page') !~ ordinal_re
         OR (p ->> 'page')::integer > 1000000
         OR jsonb_typeof(p -> 'headingPath') IS DISTINCT FROM 'array'
         OR jsonb_array_length(p -> 'headingPath') > 20 THEN
        RETURN false;
      END IF;
      FOR v IN SELECT * FROM jsonb_array_elements(p -> 'headingPath') LOOP
        IF jsonb_typeof(v) <> 'string' OR length(v #>> '{}') NOT BETWEEN 1 AND 200 THEN
          RETURN false;
        END IF;
      END LOOP;
      RETURN true;
    WHEN 'sheet_range' THEN
      RETURN (p - ARRAY['kind', 'sheet', 'range']) = '{}'::jsonb
         AND jsonb_typeof(p -> 'sheet') = 'string' AND length(p ->> 'sheet') BETWEEN 1 AND 200
         AND jsonb_typeof(p -> 'range') = 'string'
         AND (p ->> 'range') ~ '^[A-Z]{1,3}[0-9]{1,7}(:[A-Z]{1,3}[0-9]{1,7})?$';
    WHEN 'image' THEN
      RETURN (p - ARRAY['kind', 'page']) = '{}'::jsonb
         AND (NOT p ? 'page'
              OR (jsonb_typeof(p -> 'page') = 'number' AND (p ->> 'page') ~ ordinal_re
                  AND (p ->> 'page')::integer <= 1000000));
    ELSE
      RETURN false;
  END CASE;
END $$;
COMMENT ON FUNCTION tema.is_locator(jsonb) IS
  'A source locator of src/platform/locator.ts: typed, audio, pdf_page, slide, docx_page_rendered, sheet_range or image, with exactly its keys';
REVOKE ALL ON FUNCTION tema.is_locator(jsonb) FROM PUBLIC;

-- Card fields as cardFieldsSchema (src/modules/pipeline/card-fields.ts) defines them. Every field is
-- optional and may be null (not known yet). Free-text fields are non-blank strings; the rest are an
-- ID, digits, a code, a date or a level.
CREATE FUNCTION tema.is_card_fields(p jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog AS $$
DECLARE
  k  text;
  v  jsonb;
  s  text;
BEGIN
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN
    RETURN false;
  END IF;
  FOR k, v IN SELECT * FROM jsonb_each(p) LOOP
    IF jsonb_typeof(v) = 'null' THEN
      IF k NOT IN ('title', 'summary', 'counterparty', 'ask', 'timeline_text', 'author_brings',
                   'proposed_company_id', 'amount_minor', 'currency', 'timeline_date', 'confidentiality') THEN
        RETURN false;
      END IF;
      CONTINUE;
    END IF;
    s := v #>> '{}';
    CASE k
      WHEN 'title', 'summary', 'counterparty', 'ask', 'timeline_text', 'author_brings' THEN
        IF jsonb_typeof(v) <> 'string' OR btrim(s) = '' OR length(s) > 100000 THEN RETURN false; END IF;
      WHEN 'proposed_company_id' THEN
        IF jsonb_typeof(v) <> 'string'
           OR s !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
          RETURN false;
        END IF;
      WHEN 'amount_minor' THEN
        IF jsonb_typeof(v) <> 'string' OR s !~ '^(0|[1-9][0-9]{0,17})$' THEN RETURN false; END IF;
      WHEN 'currency' THEN
        IF jsonb_typeof(v) <> 'string' OR s !~ '^[A-Z]{3}$' THEN RETURN false; END IF;
      WHEN 'timeline_date' THEN
        IF jsonb_typeof(v) <> 'string' OR s !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN RETURN false; END IF;
        BEGIN
          IF to_char(s::date, 'YYYY-MM-DD') <> s THEN RETURN false; END IF;
        EXCEPTION WHEN others THEN
          RETURN false;
        END;
      WHEN 'confidentiality' THEN
        IF jsonb_typeof(v) <> 'number' OR s NOT IN ('1', '2') THEN RETURN false; END IF;
      ELSE
        RETURN false;
    END CASE;
  END LOOP;
  RETURN true;
END $$;
COMMENT ON FUNCTION tema.is_card_fields(jsonb) IS
  'Card fields as cardFieldsSchema defines them (src/modules/pipeline/card-fields.ts); C3 is never a value';
REVOKE ALL ON FUNCTION tema.is_card_fields(jsonb) FROM PUBLIC;

-- field -> segment IDs the value was taken from.
CREATE FUNCTION tema.is_field_sources(p jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog AS $$
DECLARE
  k  text;
  v  jsonb;
  e  jsonb;
BEGIN
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN
    RETURN false;
  END IF;
  FOR k, v IN SELECT * FROM jsonb_each(p) LOOP
    IF k NOT IN ('title', 'summary', 'counterparty', 'ask', 'timeline_text', 'author_brings',
                 'proposed_company_id', 'amount_minor', 'currency', 'timeline_date', 'confidentiality')
       OR jsonb_typeof(v) <> 'array' OR jsonb_array_length(v) > 1000 THEN
      RETURN false;
    END IF;
    FOR e IN SELECT * FROM jsonb_array_elements(v) LOOP
      IF jsonb_typeof(e) <> 'string'
         OR (e #>> '{}') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        RETURN false;
      END IF;
    END LOOP;
  END LOOP;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION tema.is_field_sources(jsonb) FROM PUBLIC;
-- The three checks run in CHECK constraints, which need EXECUTE of the role that inserts the row.
GRANT EXECUTE ON FUNCTION tema.is_locator(jsonb), tema.is_card_fields(jsonb), tema.is_field_sources(jsonb)
  TO tema_app, tema_worker;

-- ---------------------------------------------------------------------------------------------
-- 1. Submissions
-- ---------------------------------------------------------------------------------------------

CREATE TABLE tema.submissions (
  id                        uuid PRIMARY KEY DEFAULT uuidv7(),
  author_id                 uuid NOT NULL REFERENCES tema.users (id),
  company_id                uuid NOT NULL REFERENCES tema.companies (id),
  proposed_company_id       uuid REFERENCES tema.companies (id),
  confidentiality           smallint NOT NULL CHECK (confidentiality BETWEEN 1 AND 2),
  manual_only               boolean NOT NULL DEFAULT true,
  input_locale              text NOT NULL CHECK (input_locale ~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$'),
  state                     text NOT NULL DEFAULT 'draft' CHECK (state IN (
                              'draft', 'processing', 'awaiting_clarification', 'awaiting_confirmation',
                              'confirmed', 'abandoned', 'failed')),
  ai_route                  jsonb NOT NULL CHECK (jsonb_typeof(ai_route) = 'object' AND octet_length(ai_route::text) <= 8192),
  consent_personal_data_id  uuid NOT NULL REFERENCES tema.consents (id),
  created_at                timestamptz NOT NULL DEFAULT now(),
  confirmed_at              timestamptz,
  CONSTRAINT submissions_confirmed_at CHECK ((state = 'confirmed') = (confirmed_at IS NOT NULL))
);
CREATE INDEX submissions_author_idx ON tema.submissions (author_id, created_at);
CREATE INDEX submissions_company_idx ON tema.submissions (company_id, state);

COMMENT ON TABLE tema.submissions IS
  'An author''s proposal before it becomes a topic; state forward-only (draft -> processing -> awaiting_* -> confirmed | abandoned | failed)';
COMMENT ON COLUMN tema.submissions.company_id IS
  'The author''s submission company: the company of one of their active author memberships';
COMMENT ON COLUMN tema.submissions.confidentiality IS
  'C1 or C2; C3 never reaches the table; C2 only while intake.acceptHigherLevelsManualOnly is on';
COMMENT ON COLUMN tema.submissions.manual_only IS
  'Derived on insert: true for C2 and while the author''s live AI choice is not granted';
COMMENT ON COLUMN tema.submissions.ai_route IS
  'Evidence only: decideAiRoute per task at creation, with settings_version_id; no code path reads it to decide a model call';

-- Insert: the author creates it, from one of their author companies, at an allowed level; the state,
-- the times and manual_only are the database's.
CREATE FUNCTION tema.submissions_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor    uuid := tema.actor_id();
  v_switch   jsonb;
  v_ai       text;
BEGIN
  IF v_actor IS NULL OR v_actor <> NEW.author_id THEN
    RAISE EXCEPTION 'a submission is created by its author' USING ERRCODE = 'TS001';
  END IF;
  IF NOT EXISTS (SELECT 1
                   FROM tema.memberships m
                   JOIN tema.users u ON u.id = m.user_id AND u.status = 'active'
                   JOIN tema.companies c ON c.id = m.company_id AND c.active
                  WHERE m.user_id = NEW.author_id AND m.role_code = 'author' AND m.company_id = NEW.company_id
                    AND m.valid_from <= now() AND (m.valid_to IS NULL OR m.valid_to > now())) THEN
    RAISE EXCEPTION 'the submission company is one of the author''s active author memberships' USING ERRCODE = 'TS002';
  END IF;
  IF NEW.proposed_company_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM tema.companies c WHERE c.id = NEW.proposed_company_id AND c.active) THEN
    RAISE EXCEPTION 'the proposed company is inactive' USING ERRCODE = 'TS006';
  END IF;
  IF NEW.confidentiality = 2 THEN
    SELECT tema.setting(s.content, 'intake.acceptHigherLevelsManualOnly') INTO v_switch
      FROM tema.effective_settings(CASE WHEN NEW.company_id = tema.holding_id() THEN NULL ELSE NEW.company_id END) s;
    IF v_switch IS DISTINCT FROM 'true'::jsonb THEN
      RAISE EXCEPTION 'C2 is accepted only while intake.acceptHigherLevelsManualOnly is on' USING ERRCODE = 'TS004';
    END IF;
  END IF;
  IF NEW.confidentiality > tema.actor_role_max_level(NEW.company_id, ARRAY['author']) THEN
    RAISE EXCEPTION 'the level is above the author''s own level' USING ERRCODE = 'TS004';
  END IF;
  SELECT l.ai_processing INTO v_ai FROM tema.live_consents(NEW.author_id) l;
  NEW.manual_only := NEW.confidentiality = 2 OR v_ai IS DISTINCT FROM 'granted';
  NEW.state := 'draft';
  NEW.created_at := now();
  NEW.confirmed_at := NULL;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION tema.submissions_insert() FROM PUBLIC;
CREATE TRIGGER submissions_insert BEFORE INSERT ON tema.submissions
  FOR EACH ROW EXECUTE FUNCTION tema.submissions_insert();

-- The consent guard of §B.1: the consent named is the author's latest personal-data consent at the
-- current wording, given and not withdrawn. tema.consent_is_current answers false without an actor and
-- for anyone but the actor, so another person's consent, a withdrawn one and an older wording all fail.
CREATE FUNCTION tema.submissions_consent_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NOT coalesce(tema.consent_is_current(NEW.consent_personal_data_id, NEW.author_id), false) THEN
    RAISE EXCEPTION 'a submission needs the author''s current personal-data consent' USING ERRCODE = 'TS003';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION tema.submissions_consent_guard() FROM PUBLIC;
CREATE TRIGGER submissions_consent_guard BEFORE INSERT ON tema.submissions
  FOR EACH ROW EXECUTE FUNCTION tema.submissions_consent_guard();

-- Update: the state moves forward only; the proposed company may change while the submission is open;
-- nothing else changes; only the author confirms. Never deleted.
CREATE FUNCTION tema.submissions_forward_only() RETURNS trigger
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
    OR NEW.state IN ('confirmed', 'abandoned', 'failed')) THEN
    RAISE EXCEPTION 'submission state % cannot follow %', NEW.state, OLD.state USING ERRCODE = 'TS005';
  END IF;
  IF NEW.proposed_company_id IS DISTINCT FROM OLD.proposed_company_id AND NEW.proposed_company_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM tema.companies c WHERE c.id = NEW.proposed_company_id AND c.active) THEN
    RAISE EXCEPTION 'the proposed company is inactive' USING ERRCODE = 'TS006';
  END IF;
  IF NEW.state = 'confirmed' THEN
    IF tema.actor_id() IS DISTINCT FROM OLD.author_id THEN
      RAISE EXCEPTION 'only the author confirms a submission' USING ERRCODE = 'TS001';
    END IF;
    NEW.confirmed_at := now();
  ELSE
    NEW.confirmed_at := NULL;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION tema.submissions_forward_only() FROM PUBLIC;
CREATE TRIGGER submissions_forward_only BEFORE UPDATE OR DELETE ON tema.submissions
  FOR EACH ROW EXECUTE FUNCTION tema.submissions_forward_only();
CREATE TRIGGER submissions_no_truncate BEFORE TRUNCATE ON tema.submissions
  FOR EACH STATEMENT EXECUTE FUNCTION tema.reject_change();
ALTER TABLE tema.submissions ENABLE ALWAYS TRIGGER submissions_no_truncate;

ALTER TABLE tema.submissions ENABLE ROW LEVEL SECURITY;
CREATE POLICY submissions_app_read ON tema.submissions FOR SELECT TO tema_app
  USING (author_id = (SELECT tema.actor_id())
         OR (company_id = ANY ((SELECT tema.actor_role_company_ids(ARRAY['protocol_office']))::uuid[])
             AND confidentiality <= tema.actor_role_max_level(company_id, ARRAY['protocol_office'])));
CREATE POLICY submissions_app_insert ON tema.submissions FOR INSERT TO tema_app
  WITH CHECK (author_id = (SELECT tema.actor_id()));
CREATE POLICY submissions_app_update ON tema.submissions FOR UPDATE TO tema_app
  USING (author_id = (SELECT tema.actor_id()))
  WITH CHECK (author_id = (SELECT tema.actor_id()));
CREATE POLICY submissions_worker_read ON tema.submissions FOR SELECT TO tema_worker USING (true);
CREATE POLICY submissions_worker_update ON tema.submissions FOR UPDATE TO tema_worker USING (true) WITH CHECK (true);

GRANT SELECT ON tema.submissions TO tema_app;
GRANT INSERT (author_id, company_id, proposed_company_id, confidentiality, input_locale, ai_route,
              consent_personal_data_id) ON tema.submissions TO tema_app;
GRANT UPDATE (state, proposed_company_id) ON tema.submissions TO tema_app;
GRANT SELECT ON tema.submissions TO tema_worker;
GRANT UPDATE (state) ON tema.submissions TO tema_worker;

-- ---------------------------------------------------------------------------------------------
-- 2. Content segments
-- ---------------------------------------------------------------------------------------------

CREATE TABLE tema.content_segments (
  id             uuid PRIMARY KEY DEFAULT uuidv7(),
  submission_id  uuid NOT NULL REFERENCES tema.submissions (id),
  source_kind    text NOT NULL CHECK (source_kind IN ('typed', 'transcript', 'document', 'clarification')),
  source_id      uuid,
  ordinal        integer NOT NULL CHECK (ordinal BETWEEN 1 AND 1000000),
  locator        jsonb NOT NULL CHECK (tema.is_locator(locator)),
  text           text NOT NULL CHECK (btrim(text) <> '' AND length(text) <= 100000),
  text_sha256    text NOT NULL,
  language       text CHECK (language ~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$'),
  confidence     numeric(4, 3) CHECK (confidence BETWEEN 0 AND 1),
  hidden         boolean NOT NULL DEFAULT false,
  flags          text[] NOT NULL DEFAULT '{}' CHECK (flags <@ ARRAY[
                   'invisible_chars_removed', 'injection_suspected', 'hidden_text', 'hidden_sheet',
                   'metadata_instruction', 'low_confidence', 'ocr']::text[]),
  created_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT content_segments_text_hash CHECK (text_sha256 = encode(sha256(convert_to(text, 'UTF8')), 'hex')),
  CONSTRAINT content_segments_confidence_transcript CHECK (confidence IS NULL OR source_kind = 'transcript'),
  CONSTRAINT content_segments_source_named CHECK ((source_kind = 'typed') = (source_id IS NULL)),
  CONSTRAINT content_segments_locator_fits CHECK (CASE source_kind
    WHEN 'typed' THEN locator ->> 'kind' = 'typed'
    WHEN 'clarification' THEN locator ->> 'kind' = 'typed'
    WHEN 'transcript' THEN locator ->> 'kind' = 'audio'
    ELSE locator ->> 'kind' IN ('pdf_page', 'slide', 'docx_page_rendered', 'sheet_range', 'image') END),
  CONSTRAINT content_segments_position UNIQUE NULLS NOT DISTINCT (submission_id, source_kind, source_id, ordinal)
);
COMMENT ON TABLE tema.content_segments IS
  'Insert-only text of a submission with its locator; hidden text is shown to people and withheld from every model task';
COMMENT ON COLUMN tema.content_segments.source_id IS
  'Null for typed text; the clarifying question for an answer; the attachment or transcript in later slices';

-- Insert: the submission is still open; the source exists; the hash and the time are the database's.
CREATE FUNCTION tema.content_segments_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM tema.submissions s
                  WHERE s.id = NEW.submission_id AND s.state NOT IN ('confirmed', 'abandoned', 'failed')) THEN
    RAISE EXCEPTION 'text is added only to an open submission' USING ERRCODE = 'TS007';
  END IF;
  IF NEW.source_kind IN ('transcript', 'document') THEN
    -- Their source tables arrive with slices 1.8/1.9 (documents) and 1.11 (transcripts), which replace this function.
    RAISE EXCEPTION 'source kind % is not accepted yet', NEW.source_kind USING ERRCODE = 'TS008';
  END IF;
  IF NEW.source_kind = 'clarification'
     AND NOT EXISTS (SELECT 1 FROM tema.clarifying_questions q
                      WHERE q.id = NEW.source_id AND q.submission_id = NEW.submission_id) THEN
    RAISE EXCEPTION 'an answer names a clarifying question of the same submission' USING ERRCODE = 'TS008';
  END IF;
  NEW.text_sha256 := encode(sha256(convert_to(NEW.text, 'UTF8')), 'hex');
  NEW.created_at := now();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION tema.content_segments_insert() FROM PUBLIC;
CREATE TRIGGER content_segments_insert BEFORE INSERT ON tema.content_segments
  FOR EACH ROW EXECUTE FUNCTION tema.content_segments_insert();
CREATE TRIGGER content_segments_insert_only BEFORE UPDATE OR DELETE ON tema.content_segments
  FOR EACH ROW EXECUTE FUNCTION tema.reject_change();
CREATE TRIGGER content_segments_no_truncate BEFORE TRUNCATE ON tema.content_segments
  FOR EACH STATEMENT EXECUTE FUNCTION tema.reject_change();
ALTER TABLE tema.content_segments ENABLE ALWAYS TRIGGER content_segments_insert_only;
ALTER TABLE tema.content_segments ENABLE ALWAYS TRIGGER content_segments_no_truncate;

ALTER TABLE tema.content_segments ENABLE ROW LEVEL SECURITY;
CREATE POLICY content_segments_app_author_read ON tema.content_segments FOR SELECT TO tema_app
  USING (EXISTS (SELECT 1 FROM tema.submissions s
                  WHERE s.id = content_segments.submission_id AND s.author_id = (SELECT tema.actor_id())));
CREATE POLICY content_segments_app_insert ON tema.content_segments FOR INSERT TO tema_app
  WITH CHECK (source_kind IN ('typed', 'clarification')
              AND EXISTS (SELECT 1 FROM tema.submissions s
                           WHERE s.id = content_segments.submission_id AND s.author_id = (SELECT tema.actor_id())));
CREATE POLICY content_segments_worker_read ON tema.content_segments FOR SELECT TO tema_worker USING (true);
CREATE POLICY content_segments_worker_insert ON tema.content_segments FOR INSERT TO tema_worker WITH CHECK (true);

GRANT SELECT ON tema.content_segments TO tema_app;
GRANT INSERT (submission_id, source_kind, source_id, ordinal, locator, text, language, flags)
  ON tema.content_segments TO tema_app;
GRANT SELECT ON tema.content_segments TO tema_worker;
GRANT INSERT (submission_id, source_kind, source_id, ordinal, locator, text, language, confidence, hidden, flags)
  ON tema.content_segments TO tema_worker;

-- ---------------------------------------------------------------------------------------------
-- 3. Card drafts
-- ---------------------------------------------------------------------------------------------

CREATE TABLE tema.card_drafts (
  id               uuid PRIMARY KEY DEFAULT uuidv7(),
  submission_id    uuid NOT NULL REFERENCES tema.submissions (id),
  revision         integer NOT NULL CHECK (revision >= 1),
  origin           text NOT NULL CHECK (origin IN ('rules', 'ai', 'author')),
  fields           jsonb NOT NULL CHECK (tema.is_card_fields(fields)),
  field_sources    jsonb NOT NULL DEFAULT '{}' CHECK (tema.is_field_sources(field_sources)),
  readback         jsonb NOT NULL DEFAULT '{}' CHECK (
                     jsonb_typeof(readback) = 'object'
                     AND (readback - ARRAY['amount_minor', 'currency', 'proposed_company_id', 'counterparty']) = '{}'::jsonb
                     AND NOT jsonb_path_exists(readback, '$.* ? (@.type() != "boolean")')),
  language         text CHECK (language ~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$'),
  language_source  text CHECK (language_source IN ('detected', 'author')),
  llm_call_id      uuid,
  created_by       uuid REFERENCES tema.users (id),
  created_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT card_drafts_language_pair CHECK ((language IS NULL) = (language_source IS NULL)),
  CONSTRAINT card_drafts_ai_call CHECK ((origin = 'ai') = (llm_call_id IS NOT NULL)),
  CONSTRAINT card_drafts_author_person CHECK ((origin = 'author') = (created_by IS NOT NULL)),
  UNIQUE (submission_id, revision)
);
COMMENT ON TABLE tema.card_drafts IS
  'Insert-only revisions of the card before confirmation; origin rules (prefill), ai (slice 1.6) or author (an edit)';
COMMENT ON COLUMN tema.card_drafts.readback IS
  'Which of amount, currency, company and counterparty the author confirmed explicitly (field -> boolean)';
COMMENT ON COLUMN tema.card_drafts.llm_call_id IS
  'The model call of an ai draft; the foreign key to tema.llm_calls arrives with slice 1.6';

-- Insert: the next revision of an open submission; an author draft is the author's own; field sources
-- are segments of the same submission.
CREATE FUNCTION tema.card_drafts_insert() RETURNS trigger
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
REVOKE ALL ON FUNCTION tema.card_drafts_insert() FROM PUBLIC;
CREATE TRIGGER card_drafts_insert BEFORE INSERT ON tema.card_drafts
  FOR EACH ROW EXECUTE FUNCTION tema.card_drafts_insert();
CREATE TRIGGER card_drafts_insert_only BEFORE UPDATE OR DELETE ON tema.card_drafts
  FOR EACH ROW EXECUTE FUNCTION tema.reject_change();
CREATE TRIGGER card_drafts_no_truncate BEFORE TRUNCATE ON tema.card_drafts
  FOR EACH STATEMENT EXECUTE FUNCTION tema.reject_change();
ALTER TABLE tema.card_drafts ENABLE ALWAYS TRIGGER card_drafts_insert_only;
ALTER TABLE tema.card_drafts ENABLE ALWAYS TRIGGER card_drafts_no_truncate;

ALTER TABLE tema.card_drafts ENABLE ROW LEVEL SECURITY;
CREATE POLICY card_drafts_app_read ON tema.card_drafts FOR SELECT TO tema_app
  USING (EXISTS (SELECT 1 FROM tema.submissions s
                  WHERE s.id = card_drafts.submission_id AND s.author_id = (SELECT tema.actor_id())));
CREATE POLICY card_drafts_app_insert ON tema.card_drafts FOR INSERT TO tema_app
  WITH CHECK (origin IN ('rules', 'author')
              AND EXISTS (SELECT 1 FROM tema.submissions s
                           WHERE s.id = card_drafts.submission_id AND s.author_id = (SELECT tema.actor_id())));
CREATE POLICY card_drafts_worker_read ON tema.card_drafts FOR SELECT TO tema_worker USING (true);
CREATE POLICY card_drafts_worker_insert ON tema.card_drafts FOR INSERT TO tema_worker
  WITH CHECK (origin IN ('rules', 'ai') AND created_by IS NULL);

GRANT SELECT ON tema.card_drafts TO tema_app;
GRANT INSERT (submission_id, revision, origin, fields, field_sources, readback, language, language_source)
  ON tema.card_drafts TO tema_app;
GRANT SELECT ON tema.card_drafts TO tema_worker;
GRANT INSERT (submission_id, revision, origin, fields, field_sources, readback, language, language_source, llm_call_id)
  ON tema.card_drafts TO tema_worker;

-- ---------------------------------------------------------------------------------------------
-- 4. Clarifying questions
-- ---------------------------------------------------------------------------------------------

CREATE TABLE tema.clarifying_questions (
  id                 uuid PRIMARY KEY DEFAULT uuidv7(),
  submission_id      uuid NOT NULL REFERENCES tema.submissions (id),
  ordinal            integer NOT NULL CHECK (ordinal >= 1),
  field              text NOT NULL CHECK (field IN (
                       'title', 'summary', 'counterparty', 'ask', 'timeline_text', 'author_brings',
                       'proposed_company_id', 'amount_minor', 'currency', 'timeline_date', 'confidentiality')),
  question_key       text NOT NULL CHECK (question_key ~ '^intake\.clarify\.[a-z][a-zA-Z0-9_.]{0,63}$'),
  chosen_by          text NOT NULL CHECK (chosen_by IN ('rules', 'ai')),
  asked_at           timestamptz NOT NULL DEFAULT now(),
  answer_segment_id  uuid REFERENCES tema.content_segments (id),
  answered_at        timestamptz,
  CONSTRAINT clarifying_questions_answer_pair CHECK ((answer_segment_id IS NULL) = (answered_at IS NULL)),
  UNIQUE (submission_id, ordinal),
  UNIQUE (submission_id, field)
);
COMMENT ON TABLE tema.clarifying_questions IS
  'Questions asked before confirmation, at most intake.maxClarifyingQuestions per submission; the answer is a clarification segment';
COMMENT ON COLUMN tema.clarifying_questions.question_key IS
  'A catalog key (intake.clarify.<field>); never model text';

-- Insert: an open submission, numbered in order, within the limit of the settings in force. The
-- submission's row lock serialises concurrent questions, so the count cannot be overtaken.
CREATE FUNCTION tema.clarifying_questions_limit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_company  uuid;
  v_limit    jsonb;
  v_count    integer;
BEGIN
  SELECT s.company_id INTO v_company FROM tema.submissions s
   WHERE s.id = NEW.submission_id AND s.state NOT IN ('confirmed', 'abandoned', 'failed')
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'a question is asked only on an open submission' USING ERRCODE = 'TS007';
  END IF;
  SELECT tema.setting(s.content, 'intake.maxClarifyingQuestions') INTO v_limit
    FROM tema.effective_settings(CASE WHEN v_company = tema.holding_id() THEN NULL ELSE v_company END) s;
  SELECT count(*) INTO v_count FROM tema.clarifying_questions q WHERE q.submission_id = NEW.submission_id;
  -- No settings at all reads as the safe default of the key: zero questions.
  IF v_count + 1 > coalesce((v_limit #>> '{}')::integer, 0) THEN
    RAISE EXCEPTION 'the clarifying-question limit is reached' USING ERRCODE = 'TS010';
  END IF;
  NEW.ordinal := v_count + 1;
  NEW.asked_at := now();
  NEW.answer_segment_id := NULL;
  NEW.answered_at := NULL;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION tema.clarifying_questions_limit() FROM PUBLIC;
CREATE TRIGGER clarifying_questions_limit BEFORE INSERT ON tema.clarifying_questions
  FOR EACH ROW EXECUTE FUNCTION tema.clarifying_questions_limit();

-- Update: the answer, once, by a clarification segment of the same submission naming this question.
CREATE FUNCTION tema.clarifying_questions_answer_once() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a clarifying question is never deleted' USING ERRCODE = 'TS011';
  END IF;
  IF OLD.answer_segment_id IS NOT NULL OR NEW.answer_segment_id IS NULL
     OR (to_jsonb(NEW) - ARRAY['answer_segment_id', 'answered_at'])
        IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['answer_segment_id', 'answered_at']) THEN
    RAISE EXCEPTION 'a question is answered once, and nothing else changes' USING ERRCODE = 'TS011';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM tema.submissions s
                  WHERE s.id = OLD.submission_id AND s.state NOT IN ('confirmed', 'abandoned', 'failed')) THEN
    RAISE EXCEPTION 'a question is answered only on an open submission' USING ERRCODE = 'TS007';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM tema.content_segments g
                  WHERE g.id = NEW.answer_segment_id AND g.submission_id = OLD.submission_id
                    AND g.source_kind = 'clarification' AND g.source_id = OLD.id) THEN
    RAISE EXCEPTION 'the answer is a clarification segment naming this question' USING ERRCODE = 'TS008';
  END IF;
  NEW.answered_at := now();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION tema.clarifying_questions_answer_once() FROM PUBLIC;
CREATE TRIGGER clarifying_questions_answer_once BEFORE UPDATE OR DELETE ON tema.clarifying_questions
  FOR EACH ROW EXECUTE FUNCTION tema.clarifying_questions_answer_once();
CREATE TRIGGER clarifying_questions_no_truncate BEFORE TRUNCATE ON tema.clarifying_questions
  FOR EACH STATEMENT EXECUTE FUNCTION tema.reject_change();
ALTER TABLE tema.clarifying_questions ENABLE ALWAYS TRIGGER clarifying_questions_no_truncate;

ALTER TABLE tema.clarifying_questions ENABLE ROW LEVEL SECURITY;
CREATE POLICY clarifying_questions_app_read ON tema.clarifying_questions FOR SELECT TO tema_app
  USING (EXISTS (SELECT 1 FROM tema.submissions s
                  WHERE s.id = clarifying_questions.submission_id AND s.author_id = (SELECT tema.actor_id())));
CREATE POLICY clarifying_questions_app_insert ON tema.clarifying_questions FOR INSERT TO tema_app
  WITH CHECK (chosen_by = 'rules'
              AND EXISTS (SELECT 1 FROM tema.submissions s
                           WHERE s.id = clarifying_questions.submission_id AND s.author_id = (SELECT tema.actor_id())));
CREATE POLICY clarifying_questions_app_update ON tema.clarifying_questions FOR UPDATE TO tema_app
  USING (EXISTS (SELECT 1 FROM tema.submissions s
                  WHERE s.id = clarifying_questions.submission_id AND s.author_id = (SELECT tema.actor_id())))
  WITH CHECK (EXISTS (SELECT 1 FROM tema.submissions s
                       WHERE s.id = clarifying_questions.submission_id AND s.author_id = (SELECT tema.actor_id())));
CREATE POLICY clarifying_questions_worker_read ON tema.clarifying_questions FOR SELECT TO tema_worker USING (true);
CREATE POLICY clarifying_questions_worker_insert ON tema.clarifying_questions FOR INSERT TO tema_worker WITH CHECK (true);

GRANT SELECT ON tema.clarifying_questions TO tema_app;
GRANT INSERT (submission_id, field, question_key, chosen_by) ON tema.clarifying_questions TO tema_app;
GRANT UPDATE (answer_segment_id) ON tema.clarifying_questions TO tema_app;
GRANT SELECT ON tema.clarifying_questions TO tema_worker;
GRANT INSERT (submission_id, field, question_key, chosen_by) ON tema.clarifying_questions TO tema_worker;

-- migrate:down
DO $$ BEGIN
  RAISE EXCEPTION 'forward-only migration: restore from backup (docs/OPERATIONS.md)';
END $$;
