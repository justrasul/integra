-- migrate:up
-- Finding a topic's audit entries, and the worker's first pipeline action (Stage 1, slice 1.3;
-- docs/plans/stage-1.md §F.0.1 "Finding a topic's entries", ADR 0007 "No format change").
--
-- 1. Two partial expression indexes on audit.entries: on after ->> 'topic_id' and on
--    after ->> 'submission_id'. Every entry about a topic or a submission carries those IDs inside
--    after (§F.0.1); audit.topic_extract (slice 1.4) reads through these indexes. Additive (skill
--    audit-log): an index changes no row, no hash and no body key; the verifier is untouched.
--    Built inside the migration's transaction, not CONCURRENTLY: before the pilot audit.entries holds
--    the demo and test rows only, so the build takes moments, and a failed CONCURRENTLY build would
--    leave an invalid index behind that a forward-only migration cannot clean up in the same file. The
--    first migration that indexes audit.entries after real traffic exists uses CONCURRENTLY
--    (skill db-migrations, rule 8).
-- 2. audit.writer_actions registers topic.assessed for tema_worker (entry version 1, subject type
--    topic): the scoring job of slice 1.3 records "Not AI-assessed" for every new topic
--    (src/worker/jobs/scoring-score.ts, src/modules/pipeline/assess-manual.ts). Slice 1.6 registers
--    the actions of real scoring in its own migration.
--
-- Down path: restore from backup (forward-only).

CREATE INDEX audit_entries_after_topic_idx ON audit.entries ((after ->> 'topic_id'))
  WHERE after ? 'topic_id';
CREATE INDEX audit_entries_after_submission_idx ON audit.entries ((after ->> 'submission_id'))
  WHERE after ? 'submission_id';
COMMENT ON INDEX audit.audit_entries_after_topic_idx IS
  'A topic''s entries (docs/plans/stage-1.md §F.0.1); additive, changes no row or hash';
COMMENT ON INDEX audit.audit_entries_after_submission_idx IS
  'A submission''s entries (docs/plans/stage-1.md §F.0.1); additive, changes no row or hash';

INSERT INTO audit.writer_actions (writer, action, entry_version, subject_type) VALUES
  -- The scoring job while no model is called (src/worker/jobs/scoring-score.ts).
  ('tema_worker', 'topic.assessed', 1, 'topic');

-- migrate:down
DO $$ BEGIN
  RAISE EXCEPTION 'forward-only migration: restore from backup (docs/OPERATIONS.md)';
END $$;
