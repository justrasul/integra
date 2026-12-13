-- migrate:up
-- GET /api/health (src/app/api/health/route.ts, src/platform/health.ts) answers 200 only when the
-- database answers and the newest migration of the running build is applied. The web process runs as
-- tema_app, which could not read dbmate's version table. This grants it the version column of that
-- table and nothing else: no business data, no write, no other table.
--
-- public.schema_migrations is created by dbmate as tema_owner before the first migration runs, so it
-- exists here and tema_owner may grant on it.
-- Down path: restore from backup (forward-only); the down section fails on purpose.

GRANT SELECT (version) ON public.schema_migrations TO tema_app;

-- migrate:down
DO $$ BEGIN RAISE EXCEPTION 'forward-only migration: restore from backup (docs/OPERATIONS.md)'; END $$;
