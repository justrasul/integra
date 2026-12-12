-- migrate:up
-- Configuration module (ARCHITECTURE §4 `config/`): dictionaries and versioned settings.
--
-- 1. Write policies scoped to the role and the company. The foundation's tema.actor_has_role(role)
--    holds if the actor has the role anywhere, so a person who is protocol office in one company and
--    curator in another could write the second company's dictionaries through row-level security
--    alone. The policies below use tema.actor_role_company_ids(roles) from the access migration
--    (staff roles count only with a second factor); holding-wide rows (company_id null, stages)
--    need the role at the holding (root company).
-- 2. Column-level UPDATE grants: codes, owning company, parent company and stage of a dictionary row
--    are permanent. A row is retired with `active = false`, never moved or renamed in place.
-- 3. Every insert of a dictionary row starts at revision 1 and every update raises the revision by
--    exactly one, so each state has its own row in tema.dictionary_revisions.
-- 4. tema.effective_settings(company): the settings version in force, readable by system jobs that
--    run without an actor. It reveals configuration only, never personal data.
--
-- Nothing here touches audit tables. Down path: restore from backup (forward-only migrations).

-- ---------------------------------------------------------------------------------------------
-- 1. Write policies: protocol office of the row's company (or of the holding for holding-wide rows)
-- ---------------------------------------------------------------------------------------------

DROP POLICY companies_app_write ON tema.companies;
DROP POLICY companies_app_update ON tema.companies;
CREATE POLICY companies_app_insert ON tema.companies FOR INSERT TO tema_app
  WITH CHECK (parent_id = ANY ((SELECT tema.actor_role_company_ids(ARRAY['protocol_office']))::uuid[]));
CREATE POLICY companies_app_update ON tema.companies FOR UPDATE TO tema_app
  USING (id = ANY ((SELECT tema.actor_role_company_ids(ARRAY['protocol_office']))::uuid[]))
  WITH CHECK (id = ANY ((SELECT tema.actor_role_company_ids(ARRAY['protocol_office']))::uuid[]));

DROP POLICY business_lines_app_insert ON tema.business_lines;
DROP POLICY business_lines_app_update ON tema.business_lines;
CREATE POLICY business_lines_app_insert ON tema.business_lines FOR INSERT TO tema_app
  WITH CHECK (company_id = ANY ((SELECT tema.actor_role_company_ids(ARRAY['protocol_office']))::uuid[]));
CREATE POLICY business_lines_app_update ON tema.business_lines FOR UPDATE TO tema_app
  USING (company_id = ANY ((SELECT tema.actor_role_company_ids(ARRAY['protocol_office']))::uuid[]))
  WITH CHECK (company_id = ANY ((SELECT tema.actor_role_company_ids(ARRAY['protocol_office']))::uuid[]));

DROP POLICY departments_app_insert ON tema.departments;
DROP POLICY departments_app_update ON tema.departments;
CREATE POLICY departments_app_insert ON tema.departments FOR INSERT TO tema_app
  WITH CHECK (company_id = ANY ((SELECT tema.actor_role_company_ids(ARRAY['protocol_office']))::uuid[]));
CREATE POLICY departments_app_update ON tema.departments FOR UPDATE TO tema_app
  USING (company_id = ANY ((SELECT tema.actor_role_company_ids(ARRAY['protocol_office']))::uuid[]))
  WITH CHECK (company_id = ANY ((SELECT tema.actor_role_company_ids(ARRAY['protocol_office']))::uuid[]));

DROP POLICY stages_app_insert ON tema.stages;
DROP POLICY stages_app_update ON tema.stages;
CREATE POLICY stages_app_insert ON tema.stages FOR INSERT TO tema_app
  WITH CHECK ((SELECT tema.holding_id()) = ANY ((SELECT tema.actor_role_company_ids(ARRAY['protocol_office']))::uuid[]));
CREATE POLICY stages_app_update ON tema.stages FOR UPDATE TO tema_app
  USING ((SELECT tema.holding_id()) = ANY ((SELECT tema.actor_role_company_ids(ARRAY['protocol_office']))::uuid[]))
  WITH CHECK ((SELECT tema.holding_id()) = ANY ((SELECT tema.actor_role_company_ids(ARRAY['protocol_office']))::uuid[]));

DROP POLICY slas_app_insert ON tema.slas;
DROP POLICY slas_app_update ON tema.slas;
CREATE POLICY slas_app_insert ON tema.slas FOR INSERT TO tema_app
  WITH CHECK (coalesce(company_id, (SELECT tema.holding_id())) = ANY ((SELECT tema.actor_role_company_ids(ARRAY['protocol_office']))::uuid[]));
CREATE POLICY slas_app_update ON tema.slas FOR UPDATE TO tema_app
  USING (coalesce(company_id, (SELECT tema.holding_id())) = ANY ((SELECT tema.actor_role_company_ids(ARRAY['protocol_office']))::uuid[]))
  WITH CHECK (coalesce(company_id, (SELECT tema.holding_id())) = ANY ((SELECT tema.actor_role_company_ids(ARRAY['protocol_office']))::uuid[]));

DROP POLICY rejection_reasons_app_insert ON tema.rejection_reasons;
DROP POLICY rejection_reasons_app_update ON tema.rejection_reasons;
CREATE POLICY rejection_reasons_app_insert ON tema.rejection_reasons FOR INSERT TO tema_app
  WITH CHECK (coalesce(company_id, (SELECT tema.holding_id())) = ANY ((SELECT tema.actor_role_company_ids(ARRAY['protocol_office']))::uuid[]));
CREATE POLICY rejection_reasons_app_update ON tema.rejection_reasons FOR UPDATE TO tema_app
  USING (coalesce(company_id, (SELECT tema.holding_id())) = ANY ((SELECT tema.actor_role_company_ids(ARRAY['protocol_office']))::uuid[]))
  WITH CHECK (coalesce(company_id, (SELECT tema.holding_id())) = ANY ((SELECT tema.actor_role_company_ids(ARRAY['protocol_office']))::uuid[]));

-- A revision row names the company of the dictionary row (the company itself for kind 'company').
DROP POLICY dictionary_revisions_app_insert ON tema.dictionary_revisions;
CREATE POLICY dictionary_revisions_app_insert ON tema.dictionary_revisions FOR INSERT TO tema_app
  WITH CHECK (changed_by = (SELECT tema.actor_id())
              AND coalesce(company_id, (SELECT tema.holding_id())) = ANY ((SELECT tema.actor_role_company_ids(ARRAY['protocol_office']))::uuid[]));

DROP POLICY config_versions_app_insert ON tema.config_versions;
CREATE POLICY config_versions_app_insert ON tema.config_versions FOR INSERT TO tema_app
  WITH CHECK (created_by = (SELECT tema.actor_id())
              AND coalesce(company_id, (SELECT tema.holding_id())) = ANY ((SELECT tema.actor_role_company_ids(ARRAY['protocol_office']))::uuid[]));

-- Approval: by a top executive or the protocol office of the version's company (the holding for
-- holding-wide versions), and never by the person who proposed it. The version must be visible.
DROP POLICY config_approvals_app_insert ON tema.config_approvals;
CREATE POLICY config_approvals_app_insert ON tema.config_approvals FOR INSERT TO tema_app
  WITH CHECK (approved_by = (SELECT tema.actor_id())
              AND EXISTS (
                SELECT 1 FROM tema.config_versions v
                 WHERE v.id = config_version_id
                   AND v.created_by IS DISTINCT FROM (SELECT tema.actor_id())
                   AND coalesce(v.company_id, (SELECT tema.holding_id())) = ANY (
                         (SELECT tema.actor_role_company_ids(ARRAY['top_executive', 'protocol_office']))::uuid[])));

-- ---------------------------------------------------------------------------------------------
-- 2. Permanent columns: the application may change only what a dictionary edit changes
-- ---------------------------------------------------------------------------------------------

REVOKE UPDATE ON tema.companies, tema.business_lines, tema.departments, tema.stages, tema.slas,
  tema.rejection_reasons FROM tema_app;
GRANT UPDATE (name_i18n, active, revision) ON tema.companies TO tema_app;
GRANT UPDATE (name_i18n, default_curator_id, active, revision) ON tema.business_lines TO tema_app;
GRANT UPDATE (name_i18n, head_user_id, active, revision) ON tema.departments TO tema_app;
GRANT UPDATE (name_i18n, sort_order, is_terminal, active, revision) ON tema.stages TO tema_app;
GRANT UPDATE (duration_value, duration_unit, escalate_to_role, active, revision) ON tema.slas TO tema_app;
GRANT UPDATE (name_i18n, visible_to_author, sort_order, active, revision) ON tema.rejection_reasons TO tema_app;

-- ---------------------------------------------------------------------------------------------
-- 3. Revisions move one step at a time
-- ---------------------------------------------------------------------------------------------

CREATE FUNCTION tema.dictionary_revision_step() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'INSERT' AND NEW.revision <> 1 THEN
    RAISE EXCEPTION 'a new %.% row starts at revision 1', TG_TABLE_SCHEMA, TG_TABLE_NAME
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.revision IS DISTINCT FROM OLD.revision + 1 THEN
    RAISE EXCEPTION 'a change to %.% must raise its revision by exactly one', TG_TABLE_SCHEMA, TG_TABLE_NAME
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION tema.dictionary_revision_step() FROM PUBLIC;

CREATE TRIGGER companies_revision_step BEFORE INSERT OR UPDATE ON tema.companies
  FOR EACH ROW EXECUTE FUNCTION tema.dictionary_revision_step();
CREATE TRIGGER business_lines_revision_step BEFORE INSERT OR UPDATE ON tema.business_lines
  FOR EACH ROW EXECUTE FUNCTION tema.dictionary_revision_step();
CREATE TRIGGER departments_revision_step BEFORE INSERT OR UPDATE ON tema.departments
  FOR EACH ROW EXECUTE FUNCTION tema.dictionary_revision_step();
CREATE TRIGGER stages_revision_step BEFORE INSERT OR UPDATE ON tema.stages
  FOR EACH ROW EXECUTE FUNCTION tema.dictionary_revision_step();
CREATE TRIGGER slas_revision_step BEFORE INSERT OR UPDATE ON tema.slas
  FOR EACH ROW EXECUTE FUNCTION tema.dictionary_revision_step();
CREATE TRIGGER rejection_reasons_revision_step BEFORE INSERT OR UPDATE ON tema.rejection_reasons
  FOR EACH ROW EXECUTE FUNCTION tema.dictionary_revision_step();

-- ---------------------------------------------------------------------------------------------
-- 4. Settings in force
-- ---------------------------------------------------------------------------------------------

-- The settings version in force for a company (null: the holding as a whole):
--   1. the highest approved version of the nearest company on the path company -> ... -> root;
--   2. else the highest approved holding-wide version (company_id null);
--   3. else the first holding-wide version, the draft shipped with the release (approved = false).
-- No row: nothing is stored yet. With an actor set, the company must be in the actor's scope.
CREATE FUNCTION tema.effective_settings(p_company_id uuid)
RETURNS TABLE (config_version_id uuid, version integer, company_id uuid, content jsonb, approved boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, tema AS $$
BEGIN
  IF p_company_id IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM tema.companies c WHERE c.id = p_company_id) THEN
      RAISE EXCEPTION 'unknown company %', p_company_id USING ERRCODE = 'invalid_parameter_value';
    END IF;
    IF tema.actor_id() IS NOT NULL AND NOT (p_company_id = ANY (tema.actor_company_ids())) THEN
      RAISE EXCEPTION 'company % is outside the actor''s scope', p_company_id
        USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;

  RETURN QUERY
  WITH RECURSIVE lineage(id, depth) AS (
    SELECT p_company_id, 0 WHERE p_company_id IS NOT NULL
    UNION ALL
    SELECT c.parent_id, p.depth + 1
      FROM tema.companies c JOIN lineage p ON c.id = p.id
     WHERE c.parent_id IS NOT NULL AND p.depth < 64
  ),
  candidates AS (
    SELECT v.id, v.version, v.company_id, v.content, true AS approved, p.depth::bigint AS priority
      FROM tema.config_versions v
      JOIN tema.config_approvals a ON a.config_version_id = v.id
      JOIN lineage p ON p.id = v.company_id
     WHERE v.kind = 'settings'
    UNION ALL
    SELECT v.id, v.version, v.company_id, v.content, true, 1000000::bigint
      FROM tema.config_versions v
      JOIN tema.config_approvals a ON a.config_version_id = v.id
     WHERE v.kind = 'settings' AND v.company_id IS NULL
    UNION ALL
    (SELECT v.id, v.version, v.company_id, v.content, false, 2000000::bigint
       FROM tema.config_versions v
      WHERE v.kind = 'settings' AND v.company_id IS NULL
      ORDER BY v.version
      LIMIT 1)
  )
  SELECT cd.id, cd.version, cd.company_id, cd.content, cd.approved
    FROM candidates cd
   ORDER BY cd.priority, cd.version DESC
   LIMIT 1;
END $$;
REVOKE ALL ON FUNCTION tema.effective_settings(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tema.effective_settings(uuid) TO tema_app, tema_auditor;

-- migrate:down
-- forward-only: restore from backup
