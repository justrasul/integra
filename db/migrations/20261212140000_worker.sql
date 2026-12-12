-- migrate:up
-- Job queue schema for the background worker (pg-boss, ADR 0001; operations: docs/OPERATIONS.md).
--
-- pg-boss keeps its queues, schedules and job history in a schema of its own and manages that
-- schema itself: it installs its tables and functions on first start, migrates them when the
-- library is upgraded, creates a table per partitioned queue and per day of queue statistics at
-- run time, and rebuilds bloated indexes, which only the owner of an index may do. Its objects must
-- therefore belong to the role that runs it.
--
-- That role is tema_app, the role the web application and the worker already use; jobs are sent
-- from web requests and run by the worker. The schema itself stays with tema_owner: tema_app gets
-- USAGE and CREATE on this one schema and nothing more. It cannot create schemas or touch the
-- database, and every object it creates here belongs to it alone, so the worker never needs the
-- owner's credentials. No SECURITY DEFINER function of the tema or audit schemas has pgboss on its
-- search_path, so nothing tema_app puts here can be picked up by the owner's code.
--
-- pg-boss is started with createSchema: false, so it never runs CREATE SCHEMA (which would need
-- CREATE on the database). Job payloads carry IDs and triggers only, never personal data.

CREATE SCHEMA pgboss;

REVOKE ALL ON SCHEMA pgboss FROM PUBLIC;
GRANT USAGE, CREATE ON SCHEMA pgboss TO tema_app;

COMMENT ON SCHEMA pgboss IS
  'Background job queue (pg-boss). Objects are created and owned by tema_app; see docs/OPERATIONS.md.';

-- migrate:down
-- forward-only: restore from backup
