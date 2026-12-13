-- migrate:up
-- Settings accessors for SQL (docs/plans/stage-1.md slice 1.1, §B "Settings are read in SQL only
-- through two accessors", §B.5): settings v2 adds AI switches and new limits, while stored v1
-- documents are never rewritten. Every database reader of settings goes through these functions, so a
-- v1 document (or a v2 document without a key a later slice adds) reads as the safe default.
--
-- 1. tema.setting_keys(): the registry of the keys SQL may read, with the kind of each and its safe
--    default. src/modules/config/settings-keys.ts holds the same list (tests/settings-v1-guards.test.ts
--    compares them). Kinds:
--      switch    boolean; missing -> its safe value (false, except requireHumanCanonicalSummary: true,
--                because "false" would let a machine text stand in for a person's summary)
--      limit     integer >= 0; missing -> its lowest value
--      period    positive integer or null; missing -> JSON null ("not set": keep and warn)
--      required  no safe default (weights, bands, scoring parameters); missing -> SQL NULL, and the
--                caller must refuse
-- 2. tema.setting(content, key): the value of one key, the safe default when it is missing; an unknown
--    key or a value of the wrong type raises (fail closed).
-- 3. tema.ai_switches(): the AI switches, built only from the highest approved holding-wide settings
--    version. With none approved, or for any company-level version, everything is off. Each value is
--    already combined with ai.enabled: nothing reads as on while AI is off.
-- 4. Trigger tema.config_versions_holding_only: a company-level settings version may not switch on AI,
--    the foreign path, live evaluations or machine translation. It also reads those switches through
--    tema.setting() for every settings version, so a stored switch always has the right type.
--
-- No table changes, nothing touches audit tables. Down path: restore from backup (forward-only).

CREATE FUNCTION tema.setting_keys()
RETURNS TABLE (key text, kind text, value_type text, safe_default jsonb)
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog AS $$
  VALUES
    -- Present in v1 and v2.
    ('schemaVersion',                          'required', 'integer', NULL::jsonb),
    ('timeZone',                               'required', 'string',  NULL::jsonb),
    ('temaMeter.weights',                      'required', 'object',  NULL::jsonb),
    ('temaMeter.bands',                        'required', 'object',  NULL::jsonb),
    ('temaMeter.bands.flying',                 'required', 'integer', NULL::jsonb),
    ('temaMeter.bands.workable',               'required', 'integer', NULL::jsonb),
    ('temaMeter.bands.raw',                    'required', 'integer', NULL::jsonb),
    ('temaMeter.lowConfidenceThreshold',       'required', 'number',  NULL::jsonb),
    ('intake.maxClarifyingQuestions',          'limit',    'integer', '0'::jsonb),
    ('retention.audioDays',                    'period',   'integer', 'null'::jsonb),
    -- New in v2 (holding-only switches: ai.enabled, ai.foreignPath.enabled, ai.evals.liveEnabled,
    -- languages.machineTranslation.enabled).
    ('ai.enabled',                             'switch',   'boolean', 'false'::jsonb),
    ('ai.foreignPath.enabled',                 'switch',   'boolean', 'false'::jsonb),
    ('ai.evals.liveEnabled',                   'switch',   'boolean', 'false'::jsonb),
    ('ai.tasks.cardExtraction.enabled',        'switch',   'boolean', 'false'::jsonb),
    ('ai.tasks.clarifyingSelection.enabled',   'switch',   'boolean', 'false'::jsonb),
    ('ai.tasks.injectionScreen.enabled',       'switch',   'boolean', 'false'::jsonb),
    ('ai.tasks.criterionScoring.enabled',      'switch',   'boolean', 'false'::jsonb),
    ('ai.tasks.translation.enabled',           'switch',   'boolean', 'false'::jsonb),
    ('ai.tasks.stt.enabled',                   'switch',   'boolean', 'false'::jsonb),
    ('ai.tasks.ocr.enabled',                   'switch',   'boolean', 'false'::jsonb),
    ('ai.tasks.embedding.enabled',             'switch',   'boolean', 'false'::jsonb),
    ('intake.acceptHigherLevelsManualOnly',    'switch',   'boolean', 'false'::jsonb),
    ('intake.maxAudioSeconds',                 'limit',    'integer', '0'::jsonb),
    ('intake.maxFileBytes',                    'limit',    'integer', '0'::jsonb),
    ('intake.maxFilesPerSubmission',           'limit',    'integer', '0'::jsonb),
    ('intake.uploadTokenMinutes',              'limit',    'integer', '0'::jsonb),
    ('limits.openSubmissionsPerAuthor',        'limit',    'integer', '0'::jsonb),
    ('limits.uploadsPerAuthorPerDay',          'limit',    'integer', '0'::jsonb),
    ('limits.bytesPerAuthorPerDay',            'limit',    'integer', '0'::jsonb),
    ('storage.orphanGraceHours',               'period',   'integer', 'null'::jsonb),
    ('attachments.rescanWindowDays',           'period',   'integer', 'null'::jsonb),
    -- 1 is the lowest value: 0 would not be a lower threshold but recognition switched off.
    ('documents.ocrMinCharsPerPage',           'limit',    'integer', '1'::jsonb),
    ('temaMeter.runs',                         'required', 'integer', NULL::jsonb),
    ('temaMeter.minValidRuns',                 'required', 'integer', NULL::jsonb),
    ('temaMeter.rubricVersion',                'required', 'string',  NULL::jsonb),
    ('temaMeter.trackRecordNeutralLevel',      'required', 'integer', NULL::jsonb),
    ('temaMeter.confidence.agreementWeight',   'required', 'number',  NULL::jsonb),
    ('temaMeter.confidence.coverageWeight',    'required', 'number',  NULL::jsonb),
    ('temaMeter.confidence.quoteWeight',       'required', 'number',  NULL::jsonb),
    ('duplicates.trigramWeight',               'required', 'number',  NULL::jsonb),
    ('duplicates.textWeight',                  'required', 'number',  NULL::jsonb),
    ('duplicates.vectorWeight',                'required', 'number',  NULL::jsonb),
    ('duplicates.structuredWeight',            'required', 'number',  NULL::jsonb),
    ('duplicates.showThreshold',               'required', 'number',  NULL::jsonb),
    ('languages.contentLocales',               'required', 'array',   NULL::jsonb),
    ('languages.machineTranslation.enabled',   'switch',   'boolean', 'false'::jsonb),
    ('languages.requireHumanCanonicalSummary', 'switch',   'boolean', 'true'::jsonb),
    ('retention.transcriptDays',               'period',   'integer', 'null'::jsonb),
    ('retention.derivedTextDays',              'period',   'integer', 'null'::jsonb),
    ('retention.abandonedSubmissionDays',      'period',   'integer', 'null'::jsonb),
    ('dataSubjectRequests.responseDays',       'period',   'integer', 'null'::jsonb)
$$;
REVOKE ALL ON FUNCTION tema.setting_keys() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tema.setting_keys() TO tema_app, tema_worker, tema_auditor;

CREATE FUNCTION tema.setting(p_content jsonb, p_key text) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog, tema AS $$
DECLARE
  spec  record;
  v     jsonb;
  ok    boolean;
BEGIN
  SELECT k.kind, k.value_type, k.safe_default INTO spec FROM tema.setting_keys() k WHERE k.key = p_key;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'unknown settings key %', coalesce(p_key, '(null)') USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF p_content IS NULL OR jsonb_typeof(p_content) <> 'object' THEN
    RAISE EXCEPTION 'settings content must be a JSON object' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  v := p_content #> string_to_array(p_key, '.');
  IF v IS NULL THEN
    RETURN spec.safe_default;
  END IF;
  ok := CASE
    WHEN spec.kind = 'period' AND jsonb_typeof(v) = 'null' THEN true
    WHEN spec.kind = 'period' THEN jsonb_typeof(v) = 'number' AND (v #>> '{}') ~ '^[1-9][0-9]*$'
    WHEN spec.value_type = 'integer' THEN jsonb_typeof(v) = 'number' AND (v #>> '{}') ~ '^(0|[1-9][0-9]*)$'
    ELSE jsonb_typeof(v) = spec.value_type
  END;
  IF NOT ok THEN
    RAISE EXCEPTION 'settings key % has a value of the wrong type (expected %)', p_key, spec.value_type
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  RETURN v;
END $$;
REVOKE ALL ON FUNCTION tema.setting(jsonb, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tema.setting(jsonb, text) TO tema_app, tema_worker, tema_auditor;

-- The eight AI task switches (settings key ai.tasks.<task>.enabled).
CREATE FUNCTION tema.ai_task_codes() RETURNS text[]
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog AS $$
  SELECT ARRAY['cardExtraction', 'clarifyingSelection', 'injectionScreen', 'criterionScoring', 'translation',
               'stt', 'ocr', 'embedding']
$$;
REVOKE ALL ON FUNCTION tema.ai_task_codes() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tema.ai_task_codes() TO tema_app, tema_worker, tema_auditor;

CREATE FUNCTION tema.ai_switches()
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
    v_ai AND tema.setting(v_content, 'ai.foreignPath.enabled') = 'true'::jsonb,
    v_ai AND tema.setting(v_content, 'ai.evals.liveEnabled') = 'true'::jsonb,
    v_ai AND tema.setting(v_content, 'languages.machineTranslation.enabled') = 'true'::jsonb,
    (SELECT jsonb_object_agg(t, v_ai AND tema.setting(v_content, 'ai.tasks.' || t || '.enabled') = 'true'::jsonb)
       FROM unnest(tema.ai_task_codes()) t);
END $$;
REVOKE ALL ON FUNCTION tema.ai_switches() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tema.ai_switches() TO tema_app, tema_worker, tema_auditor;

-- Second layer behind tema.ai_switches(): a company-level settings version cannot carry a holding-only
-- switch that is on. Every settings version has its switches read through tema.setting(), which
-- raises on a value of the wrong type.
CREATE FUNCTION tema.config_versions_holding_only() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, tema AS $$
DECLARE
  v_key  text;
  v_on   boolean := false;
BEGIN
  IF NEW.kind <> 'settings' THEN
    RETURN NEW;
  END IF;
  FOR v_key IN SELECT k.key FROM tema.setting_keys() k WHERE k.kind = 'switch' LOOP
    PERFORM tema.setting(NEW.content, v_key);
  END LOOP;
  IF NEW.company_id IS NOT NULL THEN
    FOREACH v_key IN ARRAY ARRAY['ai.enabled', 'ai.foreignPath.enabled', 'ai.evals.liveEnabled',
                                 'languages.machineTranslation.enabled'] LOOP
      IF tema.setting(NEW.content, v_key) = 'true'::jsonb THEN
        v_on := true;
      END IF;
    END LOOP;
    IF v_on THEN
      RAISE EXCEPTION 'a company-level settings version cannot switch on AI, the foreign path, live evaluations or machine translation'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION tema.config_versions_holding_only() FROM PUBLIC;
CREATE TRIGGER config_versions_holding_only BEFORE INSERT ON tema.config_versions
  FOR EACH ROW EXECUTE FUNCTION tema.config_versions_holding_only();
ALTER TABLE tema.config_versions ENABLE ALWAYS TRIGGER config_versions_holding_only;

-- migrate:down
DO $$ BEGIN
  RAISE EXCEPTION 'forward-only migration: restore from backup (docs/OPERATIONS.md)';
END $$;
