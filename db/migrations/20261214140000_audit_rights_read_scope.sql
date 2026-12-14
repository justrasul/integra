-- migrate:up
-- Who reads the consent and rights-request entries of the log (review of slice 1.2; docs/plans/stage-1.md
-- slice 1.2, "Done"; §B.1).
--
-- The register of data-subject requests and a person's consent state are read by the protocol office and
-- the auditor only (each read logged). The log repeats the same facts: a dsr.received entry names the
-- requester as actor and the kind (an objection, a request for an explanation), and consent.recorded and
-- consent.withdrawn entries carry each person's AI and cross-border choices. entries_app_read also lets
-- the top executive read the log, so the top executive could read through the log what the register
-- hides.
--
-- A RESTRICTIVE policy narrows it for the two subject types only: entries with subject_type
-- 'data_subject_request' or 'consent' are read by tema_app only in the companies where the actor holds
-- the protocol-office or auditor role. Additive: entries_app_read is unchanged, no row and no entry
-- format changes (ADR 0007), and the independent verifier (tema_auditor) reads every row as before.
-- src/modules/audit/queries.ts applies the same filter, so row-level security is the backstop, not the
-- only filter.
--
-- Down path: restore from backup (forward-only).

CREATE POLICY entries_app_read_rights ON audit.entries AS RESTRICTIVE FOR SELECT TO tema_app
  USING (subject_type IS NULL
         OR subject_type NOT IN ('data_subject_request', 'consent')
         OR company_id = ANY ((SELECT tema.actor_role_company_ids(ARRAY['protocol_office', 'auditor']))::uuid[]));
COMMENT ON POLICY entries_app_read_rights ON audit.entries IS
  'Consent and rights-request entries: only the protocol office and the auditor of the company read them';

-- migrate:down
DO $$ BEGIN
  RAISE EXCEPTION 'forward-only migration: restore from backup (docs/OPERATIONS.md)';
END $$;
