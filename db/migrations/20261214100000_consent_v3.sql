-- migrate:up
-- Consent v3 (Stage 1, slice 1.2; docs/plans/stage-1.md §B.1, ADR 0010 amendment of slice 1.2).
--
-- 1. tema.consents.purpose also accepts 'cross_border_transfer'.
-- 2. tema.consent_text_versions: the register of consent wordings, one row per file in
--    src/modules/access/consent-versions/, so the database knows which version is current.
--    tema.current_consent_text_version() returns the newest (highest ordinal).
-- 3. tema.consents_guard (insert): a row must name the current version; a cross-border row is accepted
--    only granted and only while tema.ai_switches().foreign_enabled is true; the database's time.
-- 4. tema.consents_withdraw_only (update, delete): the only change is setting withdrawn_at, once, by the
--    person who gave the consent (actor = user_id), at the database's time. Replaces the blanket refusal
--    of 20261212180000_data_guards.sql §3 ("withdrawal is not built yet"): tema_app gets UPDATE on
--    withdrawn_at back.
-- 5. tema.live_consents(user_id): the live consent state every model call reads (§D.2 decideAiRoute).
-- 6. tema.consent_is_current(consent_id, user_id): the check the submissions trigger of slice 1.3 calls.
-- 7. tema.self_chain_company(user_id): the audit chain of a person's own actions (consent, rights
--    requests): the company of the active author membership, else of the earliest active membership,
--    else the holding (§B.1, data_subject_requests.company_id).
--
-- Why the two consent triggers are ordinary triggers and not ENABLE ALWAYS (unlike the insert-only
-- tables of 20261212180000 §4): they rewrite given_at and withdrawn_at with the session's time. Under
-- session_replication_role = replica (a logical replica applying rows) they must not fire, or the
-- replica would hold different times; only a superuser can set that role. The register of versions is
-- insert-only reference data, so its guards are ENABLE ALWAYS.
--
-- No row of tema.consents changes. Rows at an older version stay and are kept as history; they no longer
-- count (tema.live_consents), so the person re-accepts. Down path: restore from backup (forward-only).

-- ---------------------------------------------------------------------------------------------
-- 1. Purposes
-- ---------------------------------------------------------------------------------------------
ALTER TABLE tema.consents DROP CONSTRAINT consents_purpose_check;
ALTER TABLE tema.consents ADD CONSTRAINT consents_purpose_check
  CHECK (purpose IN ('personal_data', 'ai_processing', 'cross_border_transfer'));
COMMENT ON COLUMN tema.consents.purpose IS
  'personal_data (required to submit), ai_processing (the AI choice: granted = with AI, refused = without AI), '
  'cross_border_transfer (only while the foreign path is on; never refused, only given or absent)';
COMMENT ON COLUMN tema.consents.text_version IS
  'The consent wording the person saw (tema.consent_text_versions.version); tema.consents_guard accepts only the current one';
COMMENT ON COLUMN tema.consents.withdrawn_at IS
  'Set once, by the person, at the database''s time (tema.consents_withdraw_only); never cleared';

-- ---------------------------------------------------------------------------------------------
-- 2. The register of consent wordings
-- ---------------------------------------------------------------------------------------------
CREATE TABLE tema.consent_text_versions (
  version        text PRIMARY KEY CHECK (version ~ '^[a-z0-9][a-z0-9.-]{0,62}$'),
  ordinal        integer NOT NULL UNIQUE CHECK (ordinal > 0),
  sha256         text NOT NULL UNIQUE CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  registered_at  timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE tema.consent_text_versions IS
  'Insert-only register of consent wordings: one row per src/modules/access/consent-versions/<version>.json, '
  'inserted by the migration that ships the wording. The highest ordinal is the current version.';
COMMENT ON COLUMN tema.consent_text_versions.ordinal IS
  'Order of the wordings; a new row must be higher than every existing one';
COMMENT ON COLUMN tema.consent_text_versions.sha256 IS
  'SHA-256 of the RFC 8785 canonical JSON of the texts in the version file (src/modules/access/consent-text.ts)';

CREATE FUNCTION tema.consent_text_versions_order() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW.ordinal <= (SELECT coalesce(max(v.ordinal), 0) FROM tema.consent_text_versions v) THEN
    RAISE EXCEPTION 'a new consent text version must have the highest ordinal' USING ERRCODE = 'check_violation';
  END IF;
  NEW.registered_at := now();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION tema.consent_text_versions_order() FROM PUBLIC;
CREATE TRIGGER consent_text_versions_order BEFORE INSERT ON tema.consent_text_versions
  FOR EACH ROW EXECUTE FUNCTION tema.consent_text_versions_order();
CREATE TRIGGER consent_text_versions_insert_only BEFORE UPDATE OR DELETE ON tema.consent_text_versions
  FOR EACH ROW EXECUTE FUNCTION tema.reject_change();
CREATE TRIGGER consent_text_versions_no_truncate BEFORE TRUNCATE ON tema.consent_text_versions
  FOR EACH STATEMENT EXECUTE FUNCTION tema.reject_change();
ALTER TABLE tema.consent_text_versions ENABLE ALWAYS TRIGGER consent_text_versions_order;
ALTER TABLE tema.consent_text_versions ENABLE ALWAYS TRIGGER consent_text_versions_insert_only;
ALTER TABLE tema.consent_text_versions ENABLE ALWAYS TRIGGER consent_text_versions_no_truncate;

-- The three wordings so far. tests/access-consent-text.test.ts asserts that these rows equal the files.
INSERT INTO tema.consent_text_versions (version, ordinal, sha256) VALUES
  ('draft-2026-12-12',   1, 'e42637069e205f57a21f171ffdf90e222b2ed14ad869a8d0676b63345356245d'),
  ('draft-2026-12-12.2', 2, '046687f69ce5849a20597e93f6d94e3164ab0b941ef98770a84100140ca0e4d0'),
  ('draft-2026-12-14.3', 3, 'e3f2c5b966bc4866bce1859b8e8f927d34f7d1b7956c42f429e69c990f7ed01e');

-- Reference data without personal data: every application role reads all rows.
ALTER TABLE tema.consent_text_versions ENABLE ROW LEVEL SECURITY;
CREATE POLICY consent_text_versions_app_read ON tema.consent_text_versions FOR SELECT TO tema_app USING (true);
CREATE POLICY consent_text_versions_worker_read ON tema.consent_text_versions FOR SELECT TO tema_worker
  USING (true);
CREATE POLICY consent_text_versions_auditor_read ON tema.consent_text_versions FOR SELECT TO tema_auditor
  USING (true);
GRANT SELECT ON tema.consent_text_versions TO tema_app, tema_worker, tema_auditor;

CREATE FUNCTION tema.current_consent_text_version() RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT v.version FROM tema.consent_text_versions v ORDER BY v.ordinal DESC LIMIT 1
$$;
COMMENT ON FUNCTION tema.current_consent_text_version() IS
  'The consent wording in force: the version with the highest ordinal in tema.consent_text_versions';
REVOKE ALL ON FUNCTION tema.current_consent_text_version() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tema.current_consent_text_version() TO tema_app, tema_worker, tema_auditor;

-- ---------------------------------------------------------------------------------------------
-- 3. tema.consents_guard: only the current wording; cross-border only while the foreign path is on
-- ---------------------------------------------------------------------------------------------
-- Errors (SQLSTATE): TC001 the row names another text version than the current one; TC002 a cross-border
-- row while the foreign path is off; TC003 a cross-border row that is not granted.
CREATE FUNCTION tema.consents_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_current text := tema.current_consent_text_version();
  v_foreign boolean;
BEGIN
  IF NEW.text_version IS DISTINCT FROM v_current THEN
    RAISE EXCEPTION 'a consent must name the current text version (%), not %', v_current, NEW.text_version
      USING ERRCODE = 'TC001';
  END IF;
  IF NEW.purpose = 'cross_border_transfer' THEN
    SELECT s.foreign_enabled INTO v_foreign FROM tema.ai_switches() s;
    IF v_foreign IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'a cross-border consent is not offered while the foreign path is off'
        USING ERRCODE = 'TC002';
    END IF;
    IF NOT NEW.granted THEN
      RAISE EXCEPTION 'a cross-border consent is recorded only when it is given' USING ERRCODE = 'TC003';
    END IF;
  END IF;
  NEW.given_at := now();
  NEW.withdrawn_at := NULL;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION tema.consents_guard() FROM PUBLIC;
CREATE TRIGGER consents_guard BEFORE INSERT ON tema.consents
  FOR EACH ROW EXECUTE FUNCTION tema.consents_guard();

-- ---------------------------------------------------------------------------------------------
-- 4. tema.consents_withdraw_only: one change, by the person, once
-- ---------------------------------------------------------------------------------------------
-- Errors (SQLSTATE): TC004 anything but setting withdrawn_at of a given, not yet withdrawn consent
-- (a delete, another column, a second withdrawal, a refused consent); TC005 the actor is not the person.
CREATE FUNCTION tema.consents_withdraw_only() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a consent is never deleted; it is withdrawn' USING ERRCODE = 'TC004';
  END IF;
  IF OLD.withdrawn_at IS NOT NULL THEN
    RAISE EXCEPTION 'this consent is already withdrawn' USING ERRCODE = 'TC004';
  END IF;
  IF NEW.withdrawn_at IS NULL
     OR (to_jsonb(NEW) - 'withdrawn_at') IS DISTINCT FROM (to_jsonb(OLD) - 'withdrawn_at') THEN
    RAISE EXCEPTION 'a consent changes only by setting withdrawn_at' USING ERRCODE = 'TC004';
  END IF;
  IF NOT OLD.granted THEN
    RAISE EXCEPTION 'a refused consent has nothing to withdraw' USING ERRCODE = 'TC004';
  END IF;
  IF tema.actor_id() IS DISTINCT FROM OLD.user_id THEN
    RAISE EXCEPTION 'only the person who gave a consent can withdraw it' USING ERRCODE = 'TC005';
  END IF;
  NEW.withdrawn_at := now();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION tema.consents_withdraw_only() FROM PUBLIC;
CREATE TRIGGER consents_withdraw_only BEFORE UPDATE OR DELETE ON tema.consents
  FOR EACH ROW EXECUTE FUNCTION tema.consents_withdraw_only();
CREATE TRIGGER consents_no_truncate BEFORE TRUNCATE ON tema.consents
  FOR EACH STATEMENT EXECUTE FUNCTION tema.reject_change();
ALTER TABLE tema.consents ENABLE ALWAYS TRIGGER consents_no_truncate;

-- The person withdraws through the application (row-level security consents_app_update: own rows).
GRANT UPDATE (withdrawn_at) ON tema.consents TO tema_app;

-- ---------------------------------------------------------------------------------------------
-- 5. tema.live_consents
-- ---------------------------------------------------------------------------------------------
-- One row, built from the latest row per purpose at the current text version (given_at, then id):
--   personal_data          granted and not withdrawn;
--   ai_processing          'granted', 'refused' (the person chose "without AI"), 'withdrawn', or 'none'
--                          (no row at the current version: the person re-accepts first). Stricter than
--                          the row alone: while personal_data is not live it reads 'withdrawn' (the
--                          personal-data consent was withdrawn) or 'none', so no model task runs;
--   cross_border_transfer  granted and not withdrawn, and personal_data live;
--   text_version           the current version these values were read at;
--   accepted_version       the version of the person's latest personal-data row of any version (null if
--                          none), for the re-acceptance screen.
-- Callers: tema_app with an actor, for the actor or a person in the actor's scope (tema.user_visible, as
-- the consents_app_read policy); tema_worker without an actor (the gateway and the sandbox tasks read it
-- at every call). Anyone else is refused.
CREATE FUNCTION tema.live_consents(p_user_id uuid)
RETURNS TABLE (personal_data boolean, ai_processing text, cross_border_transfer boolean,
               text_version text, accepted_version text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor    uuid := tema.actor_id();
  v_current  text := tema.current_consent_text_version();
  v_pd       tema.consents;
  v_ai       tema.consents;
  v_cb       tema.consents;
  v_has_pd   boolean;
  v_has_ai   boolean;
  v_has_cb   boolean;
  v_pd_live  boolean;
  v_ai_state text;
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'live_consents needs a user' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  -- session_user, not current_user: inside this SECURITY DEFINER function current_user is its owner.
  IF v_actor IS NULL THEN
    IF session_user <> 'tema_worker' THEN
      RAISE EXCEPTION 'live consents are read with an actor, or by the worker' USING ERRCODE = 'insufficient_privilege';
    END IF;
  ELSIF NOT tema.user_visible(p_user_id) THEN
    RAISE EXCEPTION 'this person is outside the actor''s scope' USING ERRCODE = 'insufficient_privilege';
  END IF;

  SELECT * INTO v_pd FROM tema.consents k
   WHERE k.user_id = p_user_id AND k.purpose = 'personal_data' AND k.text_version = v_current
   ORDER BY k.given_at DESC, k.id DESC LIMIT 1;
  v_has_pd := FOUND;
  SELECT * INTO v_ai FROM tema.consents k
   WHERE k.user_id = p_user_id AND k.purpose = 'ai_processing' AND k.text_version = v_current
   ORDER BY k.given_at DESC, k.id DESC LIMIT 1;
  v_has_ai := FOUND;
  SELECT * INTO v_cb FROM tema.consents k
   WHERE k.user_id = p_user_id AND k.purpose = 'cross_border_transfer' AND k.text_version = v_current
   ORDER BY k.given_at DESC, k.id DESC LIMIT 1;
  v_has_cb := FOUND;

  v_pd_live := v_has_pd AND v_pd.granted AND v_pd.withdrawn_at IS NULL;
  v_ai_state := CASE
    WHEN NOT v_has_ai THEN 'none'
    WHEN v_ai.withdrawn_at IS NOT NULL THEN 'withdrawn'
    WHEN v_ai.granted THEN 'granted'
    ELSE 'refused'
  END;
  IF NOT v_pd_live THEN
    v_ai_state := CASE WHEN v_has_pd AND v_pd.withdrawn_at IS NOT NULL THEN 'withdrawn' ELSE 'none' END;
  END IF;

  RETURN QUERY SELECT
    v_pd_live,
    v_ai_state,
    v_pd_live AND v_has_cb AND v_cb.granted AND v_cb.withdrawn_at IS NULL,
    v_current,
    (SELECT k.text_version FROM tema.consents k
      WHERE k.user_id = p_user_id AND k.purpose = 'personal_data'
      ORDER BY k.given_at DESC, k.id DESC LIMIT 1);
END $$;
COMMENT ON FUNCTION tema.live_consents(uuid) IS
  'Live consent state of a person at the current text version; every model call reads it (decideAiRoute)';
REVOKE ALL ON FUNCTION tema.live_consents(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tema.live_consents(uuid) TO tema_app, tema_worker;

-- ---------------------------------------------------------------------------------------------
-- 6. tema.consent_is_current
-- ---------------------------------------------------------------------------------------------
-- True when the consent exists, belongs to the person, is a given personal-data consent that is not
-- withdrawn, and names the current text version; false otherwise, and false when an actor is bound and
-- is someone else. The submissions trigger of slice 1.3 (tema.submissions_consent_guard) calls it.
CREATE FUNCTION tema.consent_is_current(p_consent_id uuid, p_user_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(tema.actor_id() IS NULL OR tema.actor_id() = p_user_id, false)
     AND EXISTS (
       SELECT 1 FROM tema.consents k
        WHERE k.id = p_consent_id AND k.user_id = p_user_id AND k.purpose = 'personal_data'
          AND k.granted AND k.withdrawn_at IS NULL
          AND k.text_version = tema.current_consent_text_version())
$$;
COMMENT ON FUNCTION tema.consent_is_current(uuid, uuid) IS
  'The person''s personal-data consent is given, not withdrawn and at the current text version';
REVOKE ALL ON FUNCTION tema.consent_is_current(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tema.consent_is_current(uuid, uuid) TO tema_app;

-- ---------------------------------------------------------------------------------------------
-- 7. tema.self_chain_company
-- ---------------------------------------------------------------------------------------------
-- The company whose audit chain carries a person's own actions (consents given or withdrawn in the
-- application, rights requests): the active author membership (the earliest, if several), else the
-- earliest active membership in any role, else the holding. audit.append accepts each: the first two
-- are in tema.actor_company_ids(), and the holding chain is open to any actor. tema_app may ask only
-- about its actor; the owner (seed, tests) about anyone.
CREATE FUNCTION tema.self_chain_company(p_user_id uuid) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_company uuid;
BEGIN
  IF session_user = 'tema_app' AND tema.actor_id() IS DISTINCT FROM p_user_id THEN
    RAISE EXCEPTION 'the chain of a person''s own actions is read by that person' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT m.company_id INTO v_company
    FROM tema.memberships m
   WHERE m.user_id = p_user_id
     AND m.valid_from <= now() AND (m.valid_to IS NULL OR m.valid_to > now())
   ORDER BY (m.role_code = 'author') DESC, m.valid_from, m.created_at, m.id
   LIMIT 1;
  RETURN coalesce(v_company, tema.holding_id());
END $$;
COMMENT ON FUNCTION tema.self_chain_company(uuid) IS
  'Audit chain of a person''s own actions: active author membership, else earliest active membership, else the holding';
REVOKE ALL ON FUNCTION tema.self_chain_company(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tema.self_chain_company(uuid) TO tema_app;

-- migrate:down
DO $$ BEGIN
  RAISE EXCEPTION 'forward-only migration: restore from backup (docs/OPERATIONS.md)';
END $$;
