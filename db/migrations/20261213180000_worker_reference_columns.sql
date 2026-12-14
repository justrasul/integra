-- migrate:up
-- The worker reads reference data without person IDs (review of slice 1.1).
--
-- 20261213110000 granted tema_worker SELECT on the whole of tema.business_lines and tema.departments.
-- That includes default_curator_id and head_user_id, so the role that has "no privilege on people" could
-- map lines and departments to person IDs. The grants become column lists without those two columns.
-- Routing gets its curator candidates through tema.routing_candidates() in the slice that builds routing
-- (docs/plans/stage-1.md §E.1). A later migration that adds a column the worker needs grants it by name.
--
-- No table or row changes. Down path: restore from backup (forward-only).

REVOKE SELECT ON tema.business_lines, tema.departments FROM tema_worker;
GRANT SELECT (id, company_id, code, name_i18n, active, revision, created_at, updated_at)
  ON tema.business_lines TO tema_worker;
GRANT SELECT (id, company_id, code, name_i18n, active, revision, created_at, updated_at)
  ON tema.departments TO tema_worker;

-- migrate:down
DO $$ BEGIN
  RAISE EXCEPTION 'forward-only migration: restore from backup (docs/OPERATIONS.md)';
END $$;
