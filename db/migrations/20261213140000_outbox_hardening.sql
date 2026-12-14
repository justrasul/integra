-- migrate:up
-- Job outbox fixes from the review of slice 1.1 (docs/plans/stage-1.md §B "Job outbox", §E.2;
-- docs/research/12-stage-1-spikes.md, "Review fixes of slice 1.1").
--
-- 1. The dispatch time is the clock at the update, not the dispatcher's transaction start. created_at
--    is the enqueuer's transaction start; with now() a row enqueued by a transaction that began after the
--    dispatcher's BEGIN and committed before its scan was locked, and its mark then broke the CHECK
--    dispatched_at >= created_at (23514), rolling back the whole batch (tests/job-outbox.test.ts,
--    "began after the dispatch transaction"). clock_timestamp() at the update is later than the
--    enqueuer's commit, which is later than its start; greatest() keeps the CHECK true even if the
--    system clock is stepped back in between. The trigger still owns the value.
-- 2. The singleton key is derived from the payload in the formats of §E.2, so it can carry no free text
--    and cannot squat the key of another subject's job: tema.job_singleton_key_valid(queue, payload,
--    key). A version component (parser, engine, signature database) and the sweep slots (date, ISO week,
--    15-minute slot) have fixed patterns. src/platform/jobs.ts holds the same rules
--    (singletonKeyFor, singletonKeyValid; tests/job-payloads.test.ts checks both agree).
-- 3. start_after is at most 24 hours after created_at (a technical bound, not a business number;
--    MAX_START_AFTER_HOURS in src/platform/jobs.ts): a job cannot be parked far in the future to hold
--    its key. No queue of §E.2 delays a job today; a slice that needs a longer delay widens the bound
--    in its own migration.
--
-- No row changes. Nothing enqueues a pipeline job before this migration (the handlers arrive with later
-- slices), so the outbox is empty wherever this applies; the new CHECKs validate existing rows and fail
-- the migration otherwise. Down path: restore from backup (forward-only).

CREATE OR REPLACE FUNCTION tema.job_outbox_dispatch_only() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF OLD.dispatched_at IS NOT NULL THEN
    RAISE EXCEPTION 'job_outbox row % is already dispatched', OLD.id USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.dispatched_at IS NULL THEN
    RAISE EXCEPTION 'the only change to a job_outbox row is setting dispatched_at' USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW.id, NEW.queue, NEW.singleton_key, NEW.payload, NEW.start_after, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.queue, OLD.singleton_key, OLD.payload, OLD.start_after, OLD.created_at) THEN
    RAISE EXCEPTION 'the only change to a job_outbox row is setting dispatched_at' USING ERRCODE = 'check_violation';
  END IF;
  -- The clock now, not the transaction start: the row may have been enqueued after this transaction
  -- began. Never earlier than created_at, whatever the system clock does.
  NEW.dispatched_at := greatest(clock_timestamp(), OLD.created_at);
  RETURN NEW;
END $$;

-- The singleton key of a job, checked against its payload (§E.2 "Singleton key"):
--   intake.scan           scan:<attachment_id>
--   intake.parse          parse:<attachment_id>:<parser version>
--   intake.transcribe     stt:<attachment_id>:<engine version>
--   attachments.rescan    rescan:<attachment_id>:<signature database version>
--   intake.draft_card     card:<submission_id>:<sha256>
--   scoring.score         score:<topic_id>:<revision>:<trigger>
--   duplicates.search     dup:<topic_id>:<revision>
--   content.translate     tr:<content_text_id>:<locale>, the locale named by the trigger translate_<locale>
--   retention.sweep       retention:<YYYY-MM-DD>
--   storage.orphan_sweep  orphans:<YYYY>-w<WW>
--   llm.ledger_reconcile  ledger:<YYYYMMDD>t<HHMM>
-- A version is [0-9a-z][0-9a-z.-]{0,31}. A NULL anywhere gives false, never NULL (a CHECK passes NULL).
CREATE FUNCTION tema.job_singleton_key_valid(p_queue text, p_payload jsonb, p_key text) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog AS $$
DECLARE
  v_version constant text := '^[0-9a-z][0-9a-z.-]{0,31}$';
  v_prefix  text;
  v_ok      boolean;
BEGIN
  IF p_key IS NULL OR p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' THEN
    RETURN false;
  END IF;
  CASE p_queue
    WHEN 'intake.scan' THEN
      v_ok := p_key = 'scan:' || (p_payload ->> 'attachment_id');
    WHEN 'intake.parse', 'intake.transcribe', 'attachments.rescan' THEN
      v_prefix := CASE p_queue WHEN 'intake.parse' THEN 'parse:' WHEN 'intake.transcribe' THEN 'stt:' ELSE 'rescan:' END
                  || (p_payload ->> 'attachment_id') || ':';
      v_ok := starts_with(p_key, v_prefix) AND substr(p_key, length(v_prefix) + 1) ~ v_version;
    WHEN 'intake.draft_card' THEN
      v_ok := p_key = 'card:' || (p_payload ->> 'submission_id') || ':' || (p_payload ->> 'sha256');
    WHEN 'scoring.score' THEN
      v_ok := p_key = 'score:' || (p_payload ->> 'topic_id') || ':' || (p_payload ->> 'revision') || ':'
                      || (p_payload ->> 'trigger');
    WHEN 'duplicates.search' THEN
      v_ok := p_key = 'dup:' || (p_payload ->> 'topic_id') || ':' || (p_payload ->> 'revision');
    WHEN 'content.translate' THEN
      v_ok := (p_payload ->> 'trigger') ~ '^translate_[a-z]{2}$'
              AND p_key = 'tr:' || (p_payload ->> 'content_text_id') || ':' || substr(p_payload ->> 'trigger', 11);
    WHEN 'retention.sweep' THEN
      v_ok := p_key ~ '^retention:[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$';
    WHEN 'storage.orphan_sweep' THEN
      v_ok := p_key ~ '^orphans:[0-9]{4}-w(0[1-9]|[1-4][0-9]|5[0-3])$';
    WHEN 'llm.ledger_reconcile' THEN
      v_ok := p_key ~ '^ledger:[0-9]{4}(0[1-9]|1[0-2])(0[1-9]|[12][0-9]|3[01])t([01][0-9]|2[0-3])[0-5][0-9]$';
    ELSE
      v_ok := false;
  END CASE;
  RETURN coalesce(v_ok, false);
END $$;
REVOKE ALL ON FUNCTION tema.job_singleton_key_valid(text, jsonb, text) FROM PUBLIC;
-- A CHECK runs its function as the inserting role.
GRANT EXECUTE ON FUNCTION tema.job_singleton_key_valid(text, jsonb, text) TO tema_app, tema_worker;

ALTER TABLE tema.job_outbox
  ADD CONSTRAINT job_outbox_singleton_key_derived CHECK (tema.job_singleton_key_valid(queue, payload, singleton_key)),
  ADD CONSTRAINT job_outbox_start_after_bound CHECK (start_after IS NULL OR start_after <= created_at + interval '24 hours');

-- migrate:down
DO $$ BEGIN
  RAISE EXCEPTION 'forward-only migration: restore from backup (docs/OPERATIONS.md)';
END $$;
