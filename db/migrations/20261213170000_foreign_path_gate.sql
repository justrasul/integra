-- migrate:up
-- The foreign path stays off in the database, not only in the application (review of slice 1.1).
--
-- "The foreign path cannot be switched on" was enforced in TypeScript only (proposeSettings and
-- approveSettings refuse such a version) and by a start-up check that runs once. A holding-wide settings
-- version stored and approved some other way (a script, the owner role, an older release) made
-- tema.ai_switches() report foreign_enabled = true, also for processes that were already running.
--
-- tema.foreign_path_gate_open() says whether a model task routed to a foreign provider has an accepted
-- evaluation report for this build (docs/plans/stage-1.md §G.5). No report can be accepted before slice
-- 1.7 adds the table and the acceptance step, so it answers false; slice 1.7 replaces its body with the
-- lookup. tema.ai_switches() now reports the foreign path as on only when ai.enabled and
-- ai.foreignPath.enabled are on in the approved holding-wide version and the gate is open. Every reader
-- of the switches goes through this function, so whatever is stored, the foreign path reads as off.
--
-- No table changes, nothing touches audit tables, no stored settings version is read differently except
-- for this one switch. Down path: restore from backup (forward-only).

CREATE FUNCTION tema.foreign_path_gate_open() RETURNS boolean
LANGUAGE sql STABLE PARALLEL SAFE SET search_path = pg_catalog AS $$
  SELECT false
$$;
COMMENT ON FUNCTION tema.foreign_path_gate_open() IS
  'Whether an accepted evaluation report allows the foreign path. Always false until slice 1.7 adds the acceptance step.';
REVOKE ALL ON FUNCTION tema.foreign_path_gate_open() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tema.foreign_path_gate_open() TO tema_app, tema_worker, tema_auditor;

-- Same as in 20261213120000, except for foreign_enabled.
CREATE OR REPLACE FUNCTION tema.ai_switches()
RETURNS TABLE (config_version_id uuid, ai_enabled boolean, foreign_enabled boolean, evals_live_enabled boolean,
               machine_translation_enabled boolean, tasks jsonb)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, tema AS $$
DECLARE
  v_id       uuid;
  v_content  jsonb;
  v_ai       boolean;
BEGIN
  -- Only an approved version with company_id null counts; a company-level version never does.
  SELECT v.id, v.content INTO v_id, v_content
    FROM tema.config_versions v
    JOIN tema.config_approvals a ON a.config_version_id = v.id
   WHERE v.kind = 'settings' AND v.company_id IS NULL
   ORDER BY v.version DESC
   LIMIT 1;
  IF v_id IS NULL THEN
    RETURN QUERY SELECT NULL::uuid, false, false, false, false,
      (SELECT jsonb_object_agg(t, false) FROM unnest(tema.ai_task_codes()) t);
    RETURN;
  END IF;
  v_ai := tema.setting(v_content, 'ai.enabled') = 'true'::jsonb;
  RETURN QUERY SELECT v_id, v_ai,
    v_ai AND tema.setting(v_content, 'ai.foreignPath.enabled') = 'true'::jsonb AND tema.foreign_path_gate_open(),
    v_ai AND tema.setting(v_content, 'ai.evals.liveEnabled') = 'true'::jsonb,
    v_ai AND tema.setting(v_content, 'languages.machineTranslation.enabled') = 'true'::jsonb,
    (SELECT jsonb_object_agg(t, v_ai AND tema.setting(v_content, 'ai.tasks.' || t || '.enabled') = 'true'::jsonb)
       FROM unnest(tema.ai_task_codes()) t);
END $$;

-- migrate:down
DO $$ BEGIN
  RAISE EXCEPTION 'forward-only migration: restore from backup (docs/OPERATIONS.md)';
END $$;
