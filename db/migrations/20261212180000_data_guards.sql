-- migrate:up
-- Database guards for history, consents and memberships (review findings data-ops-08, data-ops-09,
-- data-ops-10, data-ops-14 and data-ops-15). Nothing is dropped and no row is rewritten; privileges
-- of the application role only narrow. Down path: restore from backup (forward-only).

-- ---------------------------------------------------------------------------------------------
-- 1. One open membership per person, role and scope (data-ops-08)
-- ---------------------------------------------------------------------------------------------
-- A duplicate open membership kept the role in force after one of them was ended. Existing
-- duplicates are not resolved silently: the migration stops and names them.
DO $$
DECLARE
  n integer;
BEGIN
  SELECT count(*) INTO n FROM (
    SELECT 1 FROM tema.memberships
     WHERE valid_to IS NULL
     GROUP BY user_id, role_code, company_id, business_line_id, department_id
    HAVING count(*) > 1) d;
  IF n > 0 THEN
    RAISE EXCEPTION '% duplicate open memberships: end the extra ones before this migration', n;
  END IF;
END $$;
CREATE UNIQUE INDEX memberships_one_open ON tema.memberships
  (user_id, role_code, company_id, business_line_id, department_id) NULLS NOT DISTINCT
  WHERE valid_to IS NULL;

-- ---------------------------------------------------------------------------------------------
-- 2. Times of history rows are the database's (data-ops-09)
-- ---------------------------------------------------------------------------------------------
-- The application may name the columns it supplies; created_at, approved_at and changed_at always
-- take their defaults, so history cannot be back-dated.
REVOKE INSERT ON tema.config_versions, tema.config_approvals, tema.dictionary_revisions FROM tema_app;
GRANT INSERT (kind, company_id, version, content, note, created_by) ON tema.config_versions TO tema_app;
GRANT INSERT (config_version_id, approved_by) ON tema.config_approvals TO tema_app;
GRANT INSERT (kind, entity_id, company_id, revision, data, changed_by) ON tema.dictionary_revisions TO tema_app;

-- A revision row must be the current state of an existing dictionary row: same revision, same data.
-- The application already writes it as `to_jsonb(row)` right after the change; a forged, future or
-- orphan revision is refused for every role. SECURITY DEFINER so that the check sees the row
-- whatever the caller's row-level security.
CREATE FUNCTION tema.dictionary_revision_matches_row() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, tema AS $$
DECLARE
  v_table  text;
  v_data   jsonb;
BEGIN
  v_table := CASE NEW.kind
    WHEN 'company' THEN 'tema.companies'
    WHEN 'business_line' THEN 'tema.business_lines'
    WHEN 'department' THEN 'tema.departments'
    WHEN 'stage' THEN 'tema.stages'
    WHEN 'sla' THEN 'tema.slas'
    WHEN 'rejection_reason' THEN 'tema.rejection_reasons'
  END;
  EXECUTE format('SELECT to_jsonb(t) FROM %s t WHERE t.id = $1', v_table) INTO v_data USING NEW.entity_id;
  IF v_data IS NULL THEN
    RAISE EXCEPTION 'dictionary revision for a % that does not exist', NEW.kind
      USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF (v_data ->> 'revision')::integer IS DISTINCT FROM NEW.revision OR v_data IS DISTINCT FROM NEW.data THEN
    RAISE EXCEPTION 'a dictionary revision must be the current state of its row'
      USING ERRCODE = 'check_violation';
  END IF;
  NEW.changed_at := now();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION tema.dictionary_revision_matches_row() FROM PUBLIC;
CREATE TRIGGER dictionary_revisions_match_row BEFORE INSERT ON tema.dictionary_revisions
  FOR EACH ROW EXECUTE FUNCTION tema.dictionary_revision_matches_row();

-- ---------------------------------------------------------------------------------------------
-- 3. Consents: no back-dating, no silent re-opening (data-ops-10)
-- ---------------------------------------------------------------------------------------------
-- Withdrawal is not built yet (it will be a logged action with its own trigger). Until then the
-- application may not change a consent at all, and inserts take the database's time.
ALTER TABLE tema.consents ADD CONSTRAINT consents_withdrawn_after_given
  CHECK (withdrawn_at IS NULL OR withdrawn_at >= given_at);
REVOKE UPDATE ON tema.consents FROM tema_app;
REVOKE INSERT ON tema.consents FROM tema_app;
GRANT INSERT (user_id, purpose, granted, text_version, locale, channel) ON tema.consents TO tema_app;

-- ---------------------------------------------------------------------------------------------
-- 4. Insert-only business tables also refuse TRUNCATE, and their guards are always on (data-ops-15)
-- ---------------------------------------------------------------------------------------------
-- As for audit.* (20261212110000_audit_lanes.sql): ENABLE ALWAYS keeps the triggers firing under
-- session_replication_role = replica.
CREATE TRIGGER dictionary_revisions_no_truncate BEFORE TRUNCATE ON tema.dictionary_revisions
  FOR EACH STATEMENT EXECUTE FUNCTION tema.reject_change();
CREATE TRIGGER config_versions_no_truncate BEFORE TRUNCATE ON tema.config_versions
  FOR EACH STATEMENT EXECUTE FUNCTION tema.reject_change();
CREATE TRIGGER config_approvals_no_truncate BEFORE TRUNCATE ON tema.config_approvals
  FOR EACH STATEMENT EXECUTE FUNCTION tema.reject_change();
CREATE TRIGGER access_code_redemptions_no_truncate BEFORE TRUNCATE ON tema.access_code_redemptions
  FOR EACH STATEMENT EXECUTE FUNCTION tema.reject_change();
ALTER TABLE tema.dictionary_revisions ENABLE ALWAYS TRIGGER dictionary_revisions_insert_only;
ALTER TABLE tema.dictionary_revisions ENABLE ALWAYS TRIGGER dictionary_revisions_no_truncate;
ALTER TABLE tema.dictionary_revisions ENABLE ALWAYS TRIGGER dictionary_revisions_match_row;
ALTER TABLE tema.config_versions ENABLE ALWAYS TRIGGER config_versions_insert_only;
ALTER TABLE tema.config_versions ENABLE ALWAYS TRIGGER config_versions_no_truncate;
ALTER TABLE tema.config_approvals ENABLE ALWAYS TRIGGER config_approvals_insert_only;
ALTER TABLE tema.config_approvals ENABLE ALWAYS TRIGGER config_approvals_no_truncate;
ALTER TABLE tema.access_code_redemptions ENABLE ALWAYS TRIGGER access_code_redemptions_insert_only;
ALTER TABLE tema.access_code_redemptions ENABLE ALWAYS TRIGGER access_code_redemptions_no_truncate;

-- ---------------------------------------------------------------------------------------------
-- 5. Indexes for foreign keys used by policies and deletes (data-ops-14)
-- ---------------------------------------------------------------------------------------------
-- The tables are small at Stage 0, so plain CREATE INDEX (inside the migration's transaction) holds
-- its lock for milliseconds.
CREATE INDEX access_code_redemptions_user_idx ON tema.access_code_redemptions (user_id);
CREATE INDEX access_code_redemptions_company_idx ON tema.access_code_redemptions (company_id);
CREATE INDEX dictionary_revisions_company_idx ON tema.dictionary_revisions (company_id);
CREATE INDEX config_versions_company_idx ON tema.config_versions (company_id);
CREATE INDEX access_codes_issued_by_idx ON tema.access_codes (issued_by);
CREATE INDEX memberships_granted_by_idx ON tema.memberships (granted_by);
CREATE INDEX users_sponsor_idx ON tema.users (sponsor_id);

-- users_app_read called tema.user_visible(id) for every row, and with it the recursive scope
-- function. Same rule, computed once per statement: the actor, or anyone with a membership in a
-- company where the actor holds a staff role (tema.user_in_actor_role_scope, 20261212120000_access).
CREATE FUNCTION tema.actor_staff_scope_user_ids() RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, tema AS $$
  SELECT coalesce(array_agg(DISTINCT m.user_id), '{}')
    FROM tema.memberships m
   WHERE m.company_id = ANY (tema.actor_role_company_ids(
           ARRAY(SELECT r.code FROM tema.roles r WHERE r.code <> 'author')))
$$;
REVOKE ALL ON FUNCTION tema.actor_staff_scope_user_ids() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tema.actor_staff_scope_user_ids() TO tema_app;
ALTER POLICY users_app_read ON tema.users
  USING (id = (SELECT tema.actor_id()) OR id = ANY ((SELECT tema.actor_staff_scope_user_ids())::uuid[]));

-- migrate:down
DO $$ BEGIN RAISE EXCEPTION 'forward-only migration: restore from backup (docs/OPERATIONS.md)'; END $$;
