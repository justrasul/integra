-- migrate:up
-- Consent rules after the review of slice 1.2 (docs/plans/stage-1.md slice 1.2, "Done"; §B.1). Forward
-- fix of 20261214100000_consent_v3.sql, which is applied and is not edited.
--
-- 1. One person's consent changes are serialised. tema.lock_consents(user) takes a transaction-scoped
--    advisory lock per person. consent.ts takes it as the first statement of every grant and withdrawal,
--    so it reads the live state after any change that committed before it; tema.consents_guard takes it
--    again on every insert, so a path other than consent.ts (the bot, a script) waits too.
-- 2. "Latest row wins" follows the order of commits: tema.consents_guard sets given_at to clock_timestamp()
--    at the insert, after the lock, instead of now() (the transaction's start). Two changes of one person
--    can no longer resolve against the order in which they committed. Rows written before this
--    migration keep their given_at. A withdrawal records withdrawn_at = greatest(now(), given_at): a
--    withdrawal that began before the row it withdraws was inserted (it waited for the lock) stays
--    "withdrawn at or after given" (CHECK consents_withdrawn_after_given), and the register's insert
--    trigger recognises "withdrawn by this transaction" by the same expression.
-- 3. A personal-data consent is recorded only when given (TC006), as the cross-border one (TC003): a
--    refused personal-data row has no meaning, and would hide a given one from the unique index below.
-- 4. At most one live personal-data consent per person and wording (unique index
--    consents_one_live_per_wording), so tema.consent_is_current and tema.live_consents cannot disagree.
--    Only personal_data: the AI choice and the cross-border consent are read as "the latest row given
--    after the personal-data consent in force" (5), and rows written before this migration may hold an
--    older AI row that is still given beside a newer one.
-- 5. tema.live_consents counts an AI or cross-border row only when it was given at or after the
--    personal-data consent in force. A personal-data consent recorded alone after a withdrawal (by any
--    path) therefore reads AI as 'none' and cross-border as false until the person chooses again: the
--    earlier choice never comes back by itself (§L item 28).
-- 6. Who reads a person's consent state: the person, and the protocol office and the auditor in scope
--    (plan §B.1). Other staff roles no longer read it, in tema.live_consents or in the table (policy
--    consents_app_read). The worker reads it without an actor, as before.
-- 7. tema.consent_is_current: true only for the latest personal-data row at the current wording, given
--    and not withdrawn, and only when the actor is that person. Without an actor it answers false: the
--    submissions trigger of slice 1.3 runs in the author's own transaction, with the actor bound.
--
-- Down path: restore from backup (forward-only).

-- ---------------------------------------------------------------------------------------------
-- 1. The per-person lock
-- ---------------------------------------------------------------------------------------------
CREATE FUNCTION tema.lock_consents(p_user_id uuid) RETURNS void
LANGUAGE sql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
  SELECT pg_advisory_xact_lock(hashtextextended('tema.consents:' || p_user_id::text, 0))
$$;
COMMENT ON FUNCTION tema.lock_consents(uuid) IS
  'Serialises one person''s consent changes: a transaction-scoped advisory lock, taken first by consent.ts and on every insert';
REVOKE ALL ON FUNCTION tema.lock_consents(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tema.lock_consents(uuid) TO tema_app;

-- ---------------------------------------------------------------------------------------------
-- 2, 3. tema.consents_guard
-- ---------------------------------------------------------------------------------------------
-- Errors (SQLSTATE): TC001 the row names another text version than the current one; TC002 a cross-border
-- row while the foreign path is off; TC003 a cross-border row that is not granted; TC006 a personal-data
-- row that is not granted.
CREATE OR REPLACE FUNCTION tema.consents_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_current text := tema.current_consent_text_version();
  v_foreign boolean;
BEGIN
  PERFORM tema.lock_consents(NEW.user_id);
  IF NEW.text_version IS DISTINCT FROM v_current THEN
    RAISE EXCEPTION 'a consent must name the current text version (%), not %', v_current, NEW.text_version
      USING ERRCODE = 'TC001';
  END IF;
  IF NEW.purpose = 'personal_data' AND NOT NEW.granted THEN
    RAISE EXCEPTION 'a personal-data consent is recorded only when it is given' USING ERRCODE = 'TC006';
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
  -- The time of the insert, after the lock: the order of given_at is the order of commits per person.
  NEW.given_at := clock_timestamp();
  NEW.withdrawn_at := NULL;
  RETURN NEW;
END $$;
-- tema.consents_withdraw_only: as before, with withdrawn_at = greatest(now(), given_at) (item 2).
CREATE OR REPLACE FUNCTION tema.consents_withdraw_only() RETURNS trigger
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
  -- The transaction's time, but never before the row was given: a withdrawal that waited for the
  -- person's consent lock may have begun before the row it withdraws was inserted.
  NEW.withdrawn_at := greatest(now(), OLD.given_at);
  RETURN NEW;
END $$;
COMMENT ON COLUMN tema.consents.withdrawn_at IS
  'Set by tema.consents_withdraw_only: greatest(the withdrawing transaction''s start, given_at)';

COMMENT ON COLUMN tema.consents.given_at IS
  'Set by tema.consents_guard: the time of the insert, taken under the person''s consent lock (rows before 20261214120000: the transaction''s start)';

-- ---------------------------------------------------------------------------------------------
-- 4. One live personal-data consent per person and wording
-- ---------------------------------------------------------------------------------------------
CREATE UNIQUE INDEX consents_one_live_per_wording ON tema.consents (user_id, text_version)
  WHERE purpose = 'personal_data' AND granted AND withdrawn_at IS NULL;

-- ---------------------------------------------------------------------------------------------
-- 5, 6. tema.live_consents
-- ---------------------------------------------------------------------------------------------
-- One row, built from the latest row per purpose at the current text version (given_at, then id):
--   personal_data          granted and not withdrawn;
--   ai_processing          'granted', 'refused' (the person chose "without AI"), 'withdrawn', or 'none':
--                          no AI row at the current version given at or after the personal-data consent
--                          in force (the person chooses first). While personal_data is not live it reads
--                          'withdrawn' (the personal-data consent was withdrawn) or 'none';
--   cross_border_transfer  the latest cross-border row given at or after the personal-data consent in
--                          force, granted and not withdrawn, and personal_data live;
--   text_version           the current version these values were read at;
--   accepted_version       the version of the person's latest personal-data row of any version (null if
--                          none), for the re-acceptance screen.
-- Callers: tema_app with an actor, for the actor or for a person in the scope of the actor's protocol
-- office or auditor role; tema_worker without an actor (the gateway and the sandbox tasks read it at
-- every call). Anyone else is refused.
CREATE OR REPLACE FUNCTION tema.live_consents(p_user_id uuid)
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
  v_has_ai   boolean := false;
  v_has_cb   boolean := false;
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
  ELSIF v_actor <> p_user_id
        AND NOT tema.user_in_actor_role_scope(p_user_id, ARRAY['protocol_office', 'auditor']) THEN
    RAISE EXCEPTION 'this person is outside the actor''s scope' USING ERRCODE = 'insufficient_privilege';
  END IF;

  SELECT * INTO v_pd FROM tema.consents k
   WHERE k.user_id = p_user_id AND k.purpose = 'personal_data' AND k.text_version = v_current
   ORDER BY k.given_at DESC, k.id DESC LIMIT 1;
  v_has_pd := FOUND;
  IF v_has_pd THEN
    SELECT * INTO v_ai FROM tema.consents k
     WHERE k.user_id = p_user_id AND k.purpose = 'ai_processing' AND k.text_version = v_current
       AND k.given_at >= v_pd.given_at
     ORDER BY k.given_at DESC, k.id DESC LIMIT 1;
    v_has_ai := FOUND;
    SELECT * INTO v_cb FROM tema.consents k
     WHERE k.user_id = p_user_id AND k.purpose = 'cross_border_transfer' AND k.text_version = v_current
       AND k.given_at >= v_pd.given_at
     ORDER BY k.given_at DESC, k.id DESC LIMIT 1;
    v_has_cb := FOUND;
  END IF;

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

-- The table: own rows, and the people in the scope of the actor's protocol office or auditor role.
ALTER POLICY consents_app_read ON tema.consents
  USING (user_id = (SELECT tema.actor_id())
         OR tema.user_in_actor_role_scope(user_id, ARRAY['protocol_office', 'auditor']));

-- ---------------------------------------------------------------------------------------------
-- 7. tema.consent_is_current
-- ---------------------------------------------------------------------------------------------
-- True when the actor is the person and the consent is the person's latest personal-data row at the
-- current text version, given and not withdrawn (the row tema.live_consents reads). False otherwise,
-- and false without an actor.
CREATE OR REPLACE FUNCTION tema.consent_is_current(p_consent_id uuid, p_user_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(tema.actor_id() = p_user_id, false)
     AND EXISTS (
       SELECT 1
         FROM (SELECT k.id, k.granted, k.withdrawn_at
                 FROM tema.consents k
                WHERE k.user_id = p_user_id AND k.purpose = 'personal_data'
                  AND k.text_version = tema.current_consent_text_version()
                ORDER BY k.given_at DESC, k.id DESC
                LIMIT 1) latest
        WHERE latest.id = p_consent_id AND latest.granted AND latest.withdrawn_at IS NULL)
$$;
COMMENT ON FUNCTION tema.consent_is_current(uuid, uuid) IS
  'The actor''s latest personal-data consent at the current text version is this one, given and not withdrawn';

-- migrate:down
DO $$ BEGIN
  RAISE EXCEPTION 'forward-only migration: restore from backup (docs/OPERATIONS.md)';
END $$;
