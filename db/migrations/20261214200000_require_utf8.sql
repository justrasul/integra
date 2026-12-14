-- migrate:up
-- Every TEMA database is UTF-8 (Stage 1, slice 1.3 review fixes; docs/plans/stage-1.md slice 1.3
-- "Review fixes", docs/DATA_MODEL.md §7).
--
-- A database created from template1 takes the cluster's default encoding, which may be SQL_ASCII. There
-- length() counts bytes, not characters: the CHECK length(text) <= 100000 of tema.content_segments (and
-- the other text limits) then holds about 50 000 Cyrillic or Kazakh characters while the application
-- promises 100 000, and the database stops checking that text is valid UTF-8 at all.
-- src/platform/dbadmin.ts createDatabase now creates every database with ENCODING 'UTF8' from template0;
-- this migration refuses to go on in any database that is not UTF-8, whoever created it, so no
-- environment can run the schema on another encoding. The production startup check reads the same
-- setting (src/platform/startup-checks.ts, code database_not_utf8).
--
-- Errors (SQLSTATE): TE001 the database is not UTF-8.
--
-- Changes no table, no row and no grant. Down path: restore from backup (forward-only).

DO $$
BEGIN
  IF current_setting('server_encoding') <> 'UTF8' THEN
    RAISE EXCEPTION 'TEMA needs a UTF-8 database; this one is %. Recreate it with ENCODING ''UTF8'' TEMPLATE template0',
      current_setting('server_encoding') USING ERRCODE = 'TE001';
  END IF;
END $$;

-- migrate:down
DO $$ BEGIN
  RAISE EXCEPTION 'forward-only migration: restore from backup (docs/OPERATIONS.md)';
END $$;
