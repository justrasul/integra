-- migrate:up
-- Register of data-subject requests after the review of slice 1.2 (docs/plans/stage-1.md slice 1.2,
-- "Done"; §B.1). Forward fix of 20261214110000_data_subject_requests.sql, which is applied and is not
-- edited.
--
-- 1. due_at comes from approved settings only. tema.effective_settings falls back to the unapproved
--    draft shipped with the release; a draft value of dataSubjectRequests.responseDays is a business
--    number "to be approved" (working rule 3) and must not set a deadline shown to staff and the person.
--    Without an approved value, due_at stays null and the screens say "Due date not set — legal input
--    pending".
-- 2. No refusal until a refusal can carry a reason the person sees. A rejection always has a dictionary
--    reason and a comment visible to the author (product invariant); the reason and the response text
--    arrive with slice 1.3 (content_texts and response_text_id). Until then the CHECK
--    data_subject_requests_no_refusal_yet refuses status 'refused'; slice 1.3 replaces it with "refused
--    only with a reason and a response text". NOT VALID: a development database may hold a refusal made
--    before this migration; it is not rewritten, and no new one can be made.
-- 3. A withdrawal request names a consent withdrawn by the same transaction, recognised as
--    withdrawn_at = greatest(now(), given_at), the time tema.consents_withdraw_only now records
--    (migration 20261214120000, item 2).
--
-- Down path: restore from backup (forward-only).

CREATE OR REPLACE FUNCTION tema.data_subject_requests_insert() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_days jsonb;
BEGIN
  NEW.company_id := tema.self_chain_company(NEW.user_id);
  NEW.received_at := now();
  IF NEW.kind = 'withdrawal' THEN
    -- The consent was withdrawn by this transaction: tema.consents_withdraw_only sets withdrawn_at to
    -- greatest(the transaction's time, given_at) (migration 20261214120000).
    IF NOT EXISTS (SELECT 1 FROM tema.consents k
                    WHERE k.id = NEW.consent_id AND k.user_id = NEW.user_id
                      AND k.withdrawn_at = greatest(now(), k.given_at)) THEN
      RAISE EXCEPTION 'a withdrawal request names the consent withdrawn in the same transaction'
        USING ERRCODE = 'TD001';
    END IF;
    NEW.status := 'answered';
    NEW.answered_at := now();
    NEW.answered_by := NULL;
    NEW.due_at := NULL;
  ELSE
    -- Approved settings only: an unapproved draft sets no deadline.
    SELECT tema.setting(s.content, 'dataSubjectRequests.responseDays') INTO v_days
      FROM tema.effective_settings(CASE WHEN NEW.company_id = tema.holding_id() THEN NULL ELSE NEW.company_id END) s
     WHERE s.approved;
    NEW.status := 'open';
    NEW.answered_at := NULL;
    NEW.answered_by := NULL;
    NEW.due_at := CASE WHEN jsonb_typeof(v_days) = 'number'
                       THEN now() + make_interval(days => (v_days #>> '{}')::integer)
                  END;
  END IF;
  RETURN NEW;
END $$;
COMMENT ON COLUMN tema.data_subject_requests.due_at IS
  'received_at plus dataSubjectRequests.responseDays of approved settings (calendar days); null while no approved value is set (legal input pending)';

ALTER TABLE tema.data_subject_requests
  ADD CONSTRAINT data_subject_requests_no_refusal_yet CHECK (status <> 'refused') NOT VALID;
COMMENT ON CONSTRAINT data_subject_requests_no_refusal_yet ON tema.data_subject_requests IS
  'Until slice 1.3 adds the reason and the response text the person sees, a request is answered, never refused';

-- migrate:down
DO $$ BEGIN
  RAISE EXCEPTION 'forward-only migration: restore from backup (docs/OPERATIONS.md)';
END $$;
