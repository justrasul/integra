-- migrate:up
-- Register of data-subject requests (Stage 1, slice 1.2; docs/plans/stage-1.md §B.1).
--
-- A person asks to withdraw a consent, for a copy of their data (access), objects to processing, or asks
-- for an explanation of a decision. Status is forward-only: open -> answered | refused. A withdrawal
-- request is created and answered in the transaction that withdraws the consent (consent.ts), and names
-- that consent.
--
-- company_id is the chain rule of §B.1 (tema.self_chain_company): the company of the person's active
-- author membership; for a person without one (staff), the company of their earliest active membership;
-- with no membership at all, the holding. It is set by the insert trigger, never by the caller.
--
-- due_at is computed from dataSubjectRequests.responseDays of the settings in force for that company,
-- read through tema.setting(); null while the value is null (it is: legal input pending, §L item 5). The
-- days are counted as calendar days, the earlier of the two readings; whether the law counts working
-- days is part of the same open question.
--
-- Deferred to slice 1.3 (dated note in the plan, 2026-12-14): subject_topic_id (FK topics) and
-- response_text_id (FK content_texts). Neither table exists yet; both columns are added nullable there.
--
-- Down path: restore from backup (forward-only).

CREATE TABLE tema.data_subject_requests (
  id           uuid PRIMARY KEY DEFAULT uuidv7(),
  user_id      uuid NOT NULL REFERENCES tema.users (id),
  company_id   uuid NOT NULL REFERENCES tema.companies (id),
  kind         text NOT NULL CHECK (kind IN ('withdrawal', 'access', 'objection', 'explanation')),
  consent_id   uuid UNIQUE REFERENCES tema.consents (id),
  status       text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'answered', 'refused')),
  received_at  timestamptz NOT NULL DEFAULT now(),
  due_at       timestamptz,
  answered_at  timestamptz,
  answered_by  uuid REFERENCES tema.users (id),
  CONSTRAINT data_subject_requests_withdrawal_names_consent CHECK ((kind = 'withdrawal') = (consent_id IS NOT NULL)),
  CONSTRAINT data_subject_requests_answer_matches_status CHECK ((status = 'open') = (answered_at IS NULL)),
  CONSTRAINT data_subject_requests_answered_by_person CHECK (
    status = 'open' OR kind = 'withdrawal' OR answered_by IS NOT NULL),
  CONSTRAINT data_subject_requests_open_unanswered CHECK (status <> 'open' OR answered_by IS NULL),
  CONSTRAINT data_subject_requests_due_after_received CHECK (due_at IS NULL OR due_at >= received_at),
  CONSTRAINT data_subject_requests_answered_after_received CHECK (answered_at IS NULL OR answered_at >= received_at)
);
CREATE INDEX data_subject_requests_user_idx ON tema.data_subject_requests (user_id, received_at);
CREATE INDEX data_subject_requests_company_idx ON tema.data_subject_requests (company_id, status, received_at);

COMMENT ON TABLE tema.data_subject_requests IS
  'Register of data-subject requests (withdrawal, access, objection, explanation); status forward-only open -> answered | refused';
COMMENT ON COLUMN tema.data_subject_requests.company_id IS
  'Audit chain and scope: the person''s active author membership, else earliest active membership, else the holding (set by the insert trigger)';
COMMENT ON COLUMN tema.data_subject_requests.consent_id IS
  'For kind withdrawal only: the consent withdrawn in the same transaction';
COMMENT ON COLUMN tema.data_subject_requests.due_at IS
  'received_at plus dataSubjectRequests.responseDays (calendar days); null while the setting is null (legal input pending)';
COMMENT ON COLUMN tema.data_subject_requests.answered_by IS
  'The protocol-office member who answered or refused; null for a withdrawal, which the system answers at once';

-- ---------------------------------------------------------------------------------------------
-- Insert: the chain, the times, the due date and the state are the database's
-- ---------------------------------------------------------------------------------------------
-- Errors (SQLSTATE): TD001 a withdrawal request that does not name a consent of the person withdrawn in
-- this transaction.
CREATE FUNCTION tema.data_subject_requests_insert() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_days jsonb;
BEGIN
  NEW.company_id := tema.self_chain_company(NEW.user_id);
  NEW.received_at := now();
  IF NEW.kind = 'withdrawal' THEN
    -- withdrawn_at = now(): the consent was withdrawn by this transaction (tema.consents_withdraw_only
    -- sets it to the transaction's time).
    IF NOT EXISTS (SELECT 1 FROM tema.consents k
                    WHERE k.id = NEW.consent_id AND k.user_id = NEW.user_id AND k.withdrawn_at = now()) THEN
      RAISE EXCEPTION 'a withdrawal request names the consent withdrawn in the same transaction'
        USING ERRCODE = 'TD001';
    END IF;
    NEW.status := 'answered';
    NEW.answered_at := now();
    NEW.answered_by := NULL;
    NEW.due_at := NULL;
  ELSE
    SELECT tema.setting(s.content, 'dataSubjectRequests.responseDays') INTO v_days
      FROM tema.effective_settings(CASE WHEN NEW.company_id = tema.holding_id() THEN NULL ELSE NEW.company_id END) s;
    NEW.status := 'open';
    NEW.answered_at := NULL;
    NEW.answered_by := NULL;
    NEW.due_at := CASE WHEN jsonb_typeof(v_days) = 'number'
                       THEN now() + make_interval(days => (v_days #>> '{}')::integer)
                  END;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION tema.data_subject_requests_insert() FROM PUBLIC;
CREATE TRIGGER data_subject_requests_insert BEFORE INSERT ON tema.data_subject_requests
  FOR EACH ROW EXECUTE FUNCTION tema.data_subject_requests_insert();

-- ---------------------------------------------------------------------------------------------
-- Update: forward-only, by a person other than the requester; never deleted
-- ---------------------------------------------------------------------------------------------
-- Errors (SQLSTATE): TD002 anything but open -> answered | refused with no other column changed (a delete,
-- a second answer, another column); TD003 no actor, or the actor is the requester.
CREATE FUNCTION tema.data_subject_requests_forward_only() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a data-subject request is never deleted' USING ERRCODE = 'TD002';
  END IF;
  IF OLD.status <> 'open' OR NEW.status NOT IN ('answered', 'refused')
     OR (to_jsonb(NEW) - ARRAY['status', 'answered_at', 'answered_by'])
        IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'answered_at', 'answered_by']) THEN
    RAISE EXCEPTION 'a request moves once, from open to answered or refused, and nothing else changes'
      USING ERRCODE = 'TD002';
  END IF;
  IF tema.actor_id() IS NULL OR tema.actor_id() = OLD.user_id THEN
    RAISE EXCEPTION 'a request is answered by a person other than the requester' USING ERRCODE = 'TD003';
  END IF;
  NEW.answered_at := now();
  NEW.answered_by := tema.actor_id();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION tema.data_subject_requests_forward_only() FROM PUBLIC;
CREATE TRIGGER data_subject_requests_forward_only BEFORE UPDATE OR DELETE ON tema.data_subject_requests
  FOR EACH ROW EXECUTE FUNCTION tema.data_subject_requests_forward_only();
CREATE TRIGGER data_subject_requests_no_truncate BEFORE TRUNCATE ON tema.data_subject_requests
  FOR EACH STATEMENT EXECUTE FUNCTION tema.reject_change();
ALTER TABLE tema.data_subject_requests ENABLE ALWAYS TRIGGER data_subject_requests_no_truncate;

-- ---------------------------------------------------------------------------------------------
-- Row-level security and grants
-- ---------------------------------------------------------------------------------------------
-- The person reads their own requests; an author never sees another author's. The protocol office and
-- the auditor read the requests of the companies where they hold the role (with a second factor), and
-- only the protocol office answers. The worker and tema_auditor get nothing.
ALTER TABLE tema.data_subject_requests ENABLE ROW LEVEL SECURITY;
CREATE POLICY data_subject_requests_app_read ON tema.data_subject_requests FOR SELECT TO tema_app
  USING (user_id = (SELECT tema.actor_id())
         OR company_id = ANY ((SELECT tema.actor_role_company_ids(ARRAY['protocol_office', 'auditor']))::uuid[]));
CREATE POLICY data_subject_requests_app_insert ON tema.data_subject_requests FOR INSERT TO tema_app
  WITH CHECK (user_id = (SELECT tema.actor_id()));
CREATE POLICY data_subject_requests_app_update ON tema.data_subject_requests FOR UPDATE TO tema_app
  USING (company_id = ANY ((SELECT tema.actor_role_company_ids(ARRAY['protocol_office']))::uuid[]))
  WITH CHECK (company_id = ANY ((SELECT tema.actor_role_company_ids(ARRAY['protocol_office']))::uuid[]));

GRANT SELECT ON tema.data_subject_requests TO tema_app;
GRANT INSERT (user_id, kind, consent_id) ON tema.data_subject_requests TO tema_app;
GRANT UPDATE (status) ON tema.data_subject_requests TO tema_app;

-- migrate:down
DO $$ BEGIN
  RAISE EXCEPTION 'forward-only migration: restore from backup (docs/OPERATIONS.md)';
END $$;
