-- migrate:up
-- The queue role (review of slice 1.1; ADR 0001 amendment of 2026-12-13).
--
-- Until now pg-boss and the outbox dispatcher ran as tema_app, the role of the web application. Any
-- tema_app session could therefore insert a job straight into schema pgboss, past the payload CHECK of
-- tema.job_outbox, create objects there, and mark outbox rows dispatched without sending them.
--
-- 1. tema_queue, the sixth role, runs pg-boss and the dispatcher in the worker process and nothing else.
--    It is created by `pnpm db:bootstrap` from DATABASE_QUEUE_URL (NOINHERIT, NOBYPASSRLS, a member of
--    no role); this migration refuses to run without it. It reads the job outbox and marks rows
--    dispatched, and owns what pg-boss creates in schema pgboss. It has nothing else: no business
--    table, no people, no settings, no audit function.
-- 2. Schema pgboss is dropped and created again, with USAGE and CREATE for tema_queue only; pg-boss
--    installs its tables on the worker's next start (createSchema: false, migrate: true), now owned by
--    tema_queue. The tables there belonged to tema_app, and the schema owner cannot hand another role's
--    tables over, so they are dropped with the schema.
--    WHAT IS DROPPED: the pg-boss queues, schedules and job history. Nothing of record is lost: the two
--    schedules (audit.checkpoint, audit.verify) are applied again at every worker start; an outbox row
--    not yet dispatched stays in tema.job_outbox; no pipeline handler exists before this migration, so
--    no pipeline job can be waiting; a missed nightly run is made up by the schedule's `missed` rule.
--    Apply it with the worker stopped (the compose `setup` job runs before the worker starts).
-- 3. tema_app keeps INSERT on tema.job_outbox (enqueueing in the transaction of the state change) and
--    loses SELECT and UPDATE; the dispatcher policies are now written TO tema_queue. The web process
--    holds no credential that can read, dispatch or bypass the queue.
--
-- Down path: restore from backup (forward-only). The down section fails on purpose.

DO $$
DECLARE
  r record;
BEGIN
  SELECT oid, rolsuper, rolinherit, rolbypassrls, rolcreaterole, rolcreatedb, rolreplication
    INTO r FROM pg_catalog.pg_roles WHERE rolname = 'tema_queue';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'role tema_queue does not exist: set DATABASE_QUEUE_URL and run pnpm db:bootstrap first (docs/OPERATIONS.md)';
  END IF;
  IF r.rolsuper OR r.rolinherit OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication THEN
    RAISE EXCEPTION 'role tema_queue must be NOSUPERUSER NOINHERIT NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION: run pnpm db:bootstrap';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members m WHERE m.member = r.oid) THEN
    RAISE EXCEPTION 'role tema_queue must be a member of no other role';
  END IF;
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO tema_queue', current_database());
END $$;

-- pg-boss's objects, owned by tema_app until now (see the header for what this drops and why).
DROP SCHEMA pgboss CASCADE;
CREATE SCHEMA pgboss;
REVOKE ALL ON SCHEMA pgboss FROM PUBLIC;
GRANT USAGE, CREATE ON SCHEMA pgboss TO tema_queue;
COMMENT ON SCHEMA pgboss IS
  'Background job queue (pg-boss). Objects are created and owned by tema_queue; see docs/OPERATIONS.md.';

-- The outbox: tema_queue reads and dispatches, tema_app and tema_worker only enqueue.
GRANT USAGE ON SCHEMA tema TO tema_queue;
DROP POLICY job_outbox_dispatcher_read ON tema.job_outbox;
DROP POLICY job_outbox_dispatcher_update ON tema.job_outbox;
REVOKE SELECT, UPDATE (dispatched_at) ON tema.job_outbox FROM tema_app;
GRANT SELECT, UPDATE (dispatched_at) ON tema.job_outbox TO tema_queue;
CREATE POLICY job_outbox_queue_read ON tema.job_outbox FOR SELECT TO tema_queue USING (true);
CREATE POLICY job_outbox_queue_update ON tema.job_outbox FOR UPDATE TO tema_queue
  USING (dispatched_at IS NULL) WITH CHECK (true);
-- An UPDATE re-checks the row's CHECK constraints as the updating role.
GRANT EXECUTE ON FUNCTION tema.job_payload_valid(text, jsonb), tema.job_singleton_key_valid(text, jsonb, text)
  TO tema_queue;

-- migrate:down
DO $$ BEGIN
  RAISE EXCEPTION 'forward-only migration: restore from backup (docs/OPERATIONS.md)';
END $$;
