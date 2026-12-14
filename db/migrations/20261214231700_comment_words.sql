-- migrate:up
-- A decision's comment and a conflict note say something (Stage 1, slice 1.4 review fixes; product
-- invariant "a rejection always has a dictionary reason and a comment"; docs/plans/stage-1.md slice 1.4
-- "Rules" and "Review fixes", §B.1 tema.decisions_guard).
--
-- tema.content_texts.text is CHECKed with btrim(text) <> '' (20261214180000), and btrim strips only the
-- space character: a comment of a line break, tabs, a no-break space or a zero-width space passed, and
-- tema.decisions_guard accepted a rejection with it.
--
-- CHECK content_texts_words: a text of a decision (owner_type decision: the comment) or of a conflict
-- note holds at least one letter (any script) or digit 0-9. The class is evaluated under the built-in
-- C.UTF-8 collation (pg_c_utf8), whose [[:alnum:]] is the Unicode Alphabetic property plus the ASCII
-- digits whatever the database's own locale (here C, where [[:alnum:]] would be ASCII only; research 12,
-- "Slice 1.4", review fixes). The application checks the same rule first (/[\p{Alphabetic}0-9]/u,
-- src/modules/content/words.ts), so a person sees errors.field.required instead of a driver error.
-- Existing rows are validated when the constraint is added.
--
-- Errors (SQLSTATE): 23514 check_violation, constraint content_texts_words.
--
-- Down path: restore from backup (forward-only).

ALTER TABLE tema.content_texts
  ADD CONSTRAINT content_texts_words
  CHECK (owner_type NOT IN ('decision', 'conflict_note') OR (text COLLATE pg_c_utf8) ~ '[[:alnum:]]');
COMMENT ON CONSTRAINT content_texts_words ON tema.content_texts IS
  'A decision comment or conflict note holds a letter (any script) or an ASCII digit (slice 1.4 review)';

-- migrate:down
DO $$ BEGIN
  RAISE EXCEPTION 'forward-only migration: restore from backup (docs/OPERATIONS.md)';
END $$;
