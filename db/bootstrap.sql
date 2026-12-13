-- Cluster-level bootstrap: database roles and the database itself.
--
-- Run once per environment by a database administrator (or `pnpm db:bootstrap` locally and in CI,
-- which substitutes the passwords from the environment). Migrations then run as tema_owner.
--
-- Roles (docs/adr/0006-permissions.md, docs/adr/0007-audit-log.md):
--   tema_owner    owns every schema object; used only to run migrations.
--   tema_app      the application. Row-level security applies. Cannot touch authentication secrets,
--                 can write to the audit log only through audit.append().
--   tema_auth     the authentication library. Reads and writes users and auth_* tables only.
--   tema_auditor  read-only, for the independent chain verifier.
--   tema_worker   the worker's pipeline handlers (docs/plans/stage-1.md §E.1). NOINHERIT and a member
--                 of no other role; sees rows only through policies written TO tema_worker, writes to
--                 the audit log only as the system (actor_id null, actor_role 'system').
--
-- Placeholders :owner_pw, :app_pw, :auth_pw, :auditor_pw, :worker_pw and :dbname are psql variables.

SELECT format('CREATE ROLE tema_owner LOGIN PASSWORD %L', :'owner_pw')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tema_owner') \gexec
SELECT format('CREATE ROLE tema_app LOGIN PASSWORD %L', :'app_pw')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tema_app') \gexec
SELECT format('CREATE ROLE tema_auth LOGIN PASSWORD %L', :'auth_pw')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tema_auth') \gexec
SELECT format('CREATE ROLE tema_auditor LOGIN PASSWORD %L', :'auditor_pw')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tema_auditor') \gexec
SELECT format('CREATE ROLE tema_worker LOGIN PASSWORD %L', :'worker_pw')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tema_worker') \gexec

ALTER ROLE tema_app NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
ALTER ROLE tema_auth NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
ALTER ROLE tema_auditor NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
ALTER ROLE tema_owner NOSUPERUSER NOCREATEROLE NOBYPASSRLS;
ALTER ROLE tema_worker NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOINHERIT NOREPLICATION;

SELECT format('CREATE DATABASE %I OWNER tema_owner', :'dbname')
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = :'dbname') \gexec

SELECT format('REVOKE ALL ON DATABASE %I FROM PUBLIC', :'dbname') \gexec
SELECT format('GRANT CONNECT ON DATABASE %I TO tema_app, tema_auth, tema_auditor, tema_worker', :'dbname') \gexec
