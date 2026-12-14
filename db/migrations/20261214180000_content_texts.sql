-- migrate:up
-- Content texts, and refusing a rights request again (Stage 1, slice 1.3; docs/plans/stage-1.md §B.1
-- "tema.content_texts" and "tema.data_subject_requests", §E.1, slice 1.3 "Notes from slice 1.2").
--
-- 1. tema.content_texts: free text of the system's own records, one original per owner and field, and
--    later its translations keyed by the hash of the original. Insert-only. Slice 1.3 writes originals
--    only (CHECK content_texts_originals_only); canonical and machine rows arrive with slices 1.4, 1.6
--    and 1.14, which drop that CHECK. The owners in this slice:
--      card          owner_id is a tema.topic_card_versions row; fields title, summary, ask,
--                    counterparty, author_brings, timeline; written by the topic's author, in the
--                    topic's original language;
--      dsr_response  owner_id is a tema.data_subject_requests row; field body; written by the
--                    protocol office in the request's scope, while the request is open, never by the
--                    requester (the reply the person reads).
--    decision and conflict_note need their tables (slice 1.4) and are refused until then; a segment
--    owner (a translation of a clarification answer) is never an original.
--    tema.content_texts_guard keeps those rules; machine and sample rows need tema.llm_calls (slice 1.6)
--    and are refused until then.
--    Row-level security: a card text is read by whoever reads its card version (the topic's
--    visibility); a reply by whoever reads its request (the requester, the protocol office and the
--    auditor in scope). The worker reads card texts, never replies, and may insert machine and sample
--    rows only (§E.1), which the CHECK refuses in this slice.
-- 2. tema.data_subject_requests may be refused again. A rejection always has a dictionary reason and a
--    comment visible to the author (product invariant): a refusal names a reason of
--    tema.rejection_reasons (the plan names no dictionary for it; the decision is a dated note in the
--    plan, slice 1.3) and a reply in tema.content_texts. The CHECK data_subject_requests_no_refusal_yet
--    (20261214130000) is dropped and replaced, in this migration, by data_subject_requests_refusal_explained:
--    refused exactly when a reason is named, a refusal always with a reply, an open request with
--    neither. NOT VALID for the same reason as before: a development database may hold a refusal made
--    before 20261214130000; it is not rewritten, and every new or changed row is checked.
--    tema.data_subject_requests_forward_only now also lets the closing update set the reason and the
--    reply, and checks them: the reason is active, visible to the author, and holding-wide or of the
--    request's company or one of its parents; the reply is the request's own original body text.
--    Neither column is granted to the worker.
--
-- Errors (SQLSTATE):
--   TX001 an original for owner type segment
--   TX002 a machine or sample row (slice 1.6), or an owner type whose table does not exist yet
--   TX003 an owner that does not exist, or a field the owner type does not have
--   TX004 a writer the owner does not allow
--   TX005 a card text in another language than the topic's original language
--   TX006 a reply to a request that is no longer open
--   TD004 a refusal reason that is inactive, hidden from the author or outside the request's companies
--   TD005 a reply that is not the request's own original body text
--
-- Down path: restore from backup (forward-only).

-- ---------------------------------------------------------------------------------------------
-- 1. Content texts
-- ---------------------------------------------------------------------------------------------

CREATE TABLE tema.content_texts (
  id             uuid PRIMARY KEY DEFAULT uuidv7(),
  owner_type     text NOT NULL CHECK (owner_type IN ('card', 'decision', 'conflict_note', 'dsr_response', 'segment')),
  owner_id       uuid NOT NULL,
  field          text NOT NULL CHECK (field IN (
                   'title', 'summary', 'ask', 'counterparty', 'author_brings', 'timeline', 'comment', 'body')),
  locale         text NOT NULL CHECK (locale ~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$'),
  text           text NOT NULL CHECK (btrim(text) <> '' AND length(text) <= 100000),
  source_sha256  text NOT NULL CHECK (source_sha256 ~ '^[0-9a-f]{64}$'),
  engine         text NOT NULL CHECK (engine IN ('original', 'human', 'machine', 'sample')),
  engine_detail  text CHECK (engine_detail ~ '^[A-Za-z0-9_.:/@-]{1,200}$'),
  is_original    boolean NOT NULL,
  is_canonical   boolean NOT NULL DEFAULT false,
  llm_call_id    uuid,
  created_by     uuid REFERENCES tema.users (id),
  created_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT content_texts_original_engine CHECK ((engine = 'original') = is_original),
  CONSTRAINT content_texts_canonical_english CHECK (NOT is_canonical OR locale = 'en'),
  CONSTRAINT content_texts_detail_for_models CHECK (engine IN ('machine', 'sample') OR engine_detail IS NULL),
  CONSTRAINT content_texts_original_hash CHECK (
    NOT is_original OR source_sha256 = encode(sha256(convert_to(text, 'UTF8')), 'hex')),
  CONSTRAINT content_texts_originals_only CHECK (is_original AND NOT is_canonical),
  CONSTRAINT content_texts_one_per_engine UNIQUE (owner_type, owner_id, field, locale, source_sha256, engine)
);
CREATE UNIQUE INDEX content_texts_one_original ON tema.content_texts (owner_type, owner_id, field) WHERE is_original;
CREATE UNIQUE INDEX content_texts_one_canonical ON tema.content_texts (owner_type, owner_id, field, source_sha256)
  WHERE is_canonical;

COMMENT ON TABLE tema.content_texts IS
  'Insert-only free text of cards, decisions and replies: one original per owner and field, translations keyed by the original''s hash';
COMMENT ON COLUMN tema.content_texts.source_sha256 IS
  'SHA-256 of the original this row is or derives from (an original: of its own text)';
COMMENT ON CONSTRAINT content_texts_originals_only ON tema.content_texts IS
  'Slice 1.3 writes originals only; the slices that add canonical and machine rows (1.4, 1.6, 1.14) drop this CHECK';

CREATE FUNCTION tema.content_texts_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor   uuid := tema.actor_id();
  t         tema.topics;
  r         tema.data_subject_requests;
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
    SELECT tp.* INTO t FROM tema.topic_card_versions v JOIN tema.topics tp ON tp.id = v.topic_id WHERE v.id = NEW.owner_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'the card version does not exist' USING ERRCODE = 'TX003';
    END IF;
    IF NEW.is_original THEN
      IF v_actor IS NULL OR v_actor <> t.author_id THEN
        RAISE EXCEPTION 'the original card text is the topic''s author''s' USING ERRCODE = 'TX004';
      END IF;
      IF NEW.locale <> t.original_language THEN
        RAISE EXCEPTION 'the original card text is in the topic''s original language' USING ERRCODE = 'TX005';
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
REVOKE ALL ON FUNCTION tema.content_texts_guard() FROM PUBLIC;
CREATE TRIGGER content_texts_guard BEFORE INSERT ON tema.content_texts
  FOR EACH ROW EXECUTE FUNCTION tema.content_texts_guard();
CREATE TRIGGER content_texts_insert_only BEFORE UPDATE OR DELETE ON tema.content_texts
  FOR EACH ROW EXECUTE FUNCTION tema.reject_change();
CREATE TRIGGER content_texts_no_truncate BEFORE TRUNCATE ON tema.content_texts
  FOR EACH STATEMENT EXECUTE FUNCTION tema.reject_change();
ALTER TABLE tema.content_texts ENABLE ALWAYS TRIGGER content_texts_insert_only;
ALTER TABLE tema.content_texts ENABLE ALWAYS TRIGGER content_texts_no_truncate;

-- Row-level security: the owner's visibility decides (a subquery applies the owner table's policies).
ALTER TABLE tema.content_texts ENABLE ROW LEVEL SECURITY;
CREATE POLICY content_texts_app_read ON tema.content_texts FOR SELECT TO tema_app
  USING ((owner_type = 'card'
          AND EXISTS (SELECT 1 FROM tema.topic_card_versions v WHERE v.id = content_texts.owner_id))
      OR (owner_type = 'dsr_response'
          AND EXISTS (SELECT 1 FROM tema.data_subject_requests r WHERE r.id = content_texts.owner_id)));
CREATE POLICY content_texts_app_insert ON tema.content_texts FOR INSERT TO tema_app
  WITH CHECK (is_original AND owner_type IN ('card', 'dsr_response') AND created_by = (SELECT tema.actor_id()));
CREATE POLICY content_texts_worker_read ON tema.content_texts FOR SELECT TO tema_worker
  USING (owner_type <> 'dsr_response');
CREATE POLICY content_texts_worker_insert ON tema.content_texts FOR INSERT TO tema_worker
  WITH CHECK (engine IN ('machine', 'sample') AND created_by IS NULL);

GRANT SELECT ON tema.content_texts TO tema_app;
GRANT INSERT (owner_type, owner_id, field, locale, text, engine, is_original) ON tema.content_texts TO tema_app;
GRANT SELECT ON tema.content_texts TO tema_worker;
GRANT INSERT (owner_type, owner_id, field, locale, text, source_sha256, engine, engine_detail, is_original,
              is_canonical, llm_call_id) ON tema.content_texts TO tema_worker;

-- ---------------------------------------------------------------------------------------------
-- 2. Refusing a rights request, with a reason and a reply
-- ---------------------------------------------------------------------------------------------

ALTER TABLE tema.data_subject_requests
  ADD COLUMN refusal_reason_id uuid REFERENCES tema.rejection_reasons (id),
  ADD COLUMN response_text_id uuid REFERENCES tema.content_texts (id);
COMMENT ON COLUMN tema.data_subject_requests.refusal_reason_id IS
  'For a refusal: a reason of tema.rejection_reasons, active and visible to the author when chosen';
COMMENT ON COLUMN tema.data_subject_requests.response_text_id IS
  'The reply the person reads (tema.content_texts, owner_type dsr_response, field body); required for a refusal';

ALTER TABLE tema.data_subject_requests DROP CONSTRAINT data_subject_requests_no_refusal_yet;
ALTER TABLE tema.data_subject_requests
  ADD CONSTRAINT data_subject_requests_refusal_explained CHECK (
    (status = 'refused') = (refusal_reason_id IS NOT NULL)
    AND (status <> 'refused' OR response_text_id IS NOT NULL)
    AND (status <> 'open' OR response_text_id IS NULL)) NOT VALID;
COMMENT ON CONSTRAINT data_subject_requests_refusal_explained ON tema.data_subject_requests IS
  'A refusal always has a dictionary reason and a reply the person reads; an open request has neither';

CREATE OR REPLACE FUNCTION tema.data_subject_requests_forward_only() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a data-subject request is never deleted' USING ERRCODE = 'TD002';
  END IF;
  IF OLD.status <> 'open' OR NEW.status NOT IN ('answered', 'refused')
     OR (to_jsonb(NEW) - ARRAY['status', 'answered_at', 'answered_by', 'refusal_reason_id', 'response_text_id'])
        IS DISTINCT FROM
        (to_jsonb(OLD) - ARRAY['status', 'answered_at', 'answered_by', 'refusal_reason_id', 'response_text_id']) THEN
    RAISE EXCEPTION 'a request moves once, from open to answered or refused, and nothing else changes'
      USING ERRCODE = 'TD002';
  END IF;
  IF tema.actor_id() IS NULL OR tema.actor_id() = OLD.user_id THEN
    RAISE EXCEPTION 'a request is answered by a person other than the requester' USING ERRCODE = 'TD003';
  END IF;
  IF NEW.refusal_reason_id IS NOT NULL AND NOT EXISTS (
       WITH RECURSIVE chain(id, depth) AS (
         SELECT OLD.company_id, 0
         UNION ALL
         SELECT c.parent_id, ch.depth + 1 FROM tema.companies c JOIN chain ch ON c.id = ch.id
          WHERE c.parent_id IS NOT NULL AND ch.depth < 64)
       SELECT 1 FROM tema.rejection_reasons x
        WHERE x.id = NEW.refusal_reason_id AND x.active AND x.visible_to_author
          AND (x.company_id IS NULL OR x.company_id IN (SELECT ch.id FROM chain ch))) THEN
    RAISE EXCEPTION 'a refusal reason is active, visible to the author and of the request''s companies'
      USING ERRCODE = 'TD004';
  END IF;
  IF NEW.response_text_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM tema.content_texts x
        WHERE x.id = NEW.response_text_id AND x.owner_type = 'dsr_response' AND x.owner_id = OLD.id
          AND x.field = 'body' AND x.is_original) THEN
    RAISE EXCEPTION 'the reply is the request''s own original body text' USING ERRCODE = 'TD005';
  END IF;
  NEW.answered_at := now();
  NEW.answered_by := tema.actor_id();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION tema.data_subject_requests_forward_only() FROM PUBLIC;

GRANT UPDATE (refusal_reason_id, response_text_id) ON tema.data_subject_requests TO tema_app;

-- migrate:down
DO $$ BEGIN
  RAISE EXCEPTION 'forward-only migration: restore from backup (docs/OPERATIONS.md)';
END $$;
