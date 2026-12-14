-- migrate:up
-- Consent wording draft-2026-12-14.4 (review of slice 1.2; docs/plans/stage-1.md slice 1.2, "Done";
-- ADR 0010, amendment of slice 1.2). The texts are in
-- src/modules/access/consent-versions/draft-2026-12-14.4.json; tests/access-consent-text.test.ts asserts
-- that this register equals the archive files.
--
-- Compared with .3, the wording adds what research 03 lists as the minimum content of a consent (the
-- operator's BIN, financial details and related persons in the data list, the categories of third
-- parties, no publication in public sources, the validity term), names the AI tasks the consent covers
-- (speech recognition, reading files, the draft card, clarifying questions, the search for similar
-- proposals, the check for hidden instructions, translation, the advisory score), says that withdrawing
-- personal data also turns AI review off, and stops two promises the system cannot keep: names and
-- contacts are removed before a transfer but some details may remain, and the voice is not used to
-- identify the person (no voice biometrics). The lawyers' wording is still placeholders, in square
-- brackets.
--
-- Being the highest ordinal, it becomes the current version at once: tema.consents_guard accepts new
-- consents only at it, and every person whose personal-data consent names .3 or older reads as not live
-- in tema.live_consents and is sent to the re-acceptance screen (by design: §L item 28).
--
-- Down path: restore from backup (forward-only).

INSERT INTO tema.consent_text_versions (version, ordinal, sha256) VALUES
  ('draft-2026-12-14.4', 4, '869affe1f9cecd26691f6f7dd9d95c4decf64338dd8c2869eae1c0c3493681ea');

-- migrate:down
DO $$ BEGIN
  RAISE EXCEPTION 'forward-only migration: restore from backup (docs/OPERATIONS.md)';
END $$;
