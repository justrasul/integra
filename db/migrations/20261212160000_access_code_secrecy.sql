-- migrate:up
-- Access-code hashes are not readable by the application or the auditor role (review finding
-- security-05; ADR 0010 amendment of 2026-12-12).
--
-- Codes are now stored as HMAC-SHA-256 with a key derived from the server secret (code-format.ts),
-- so a copy of the table no longer lets anyone search the 25 unknown bits offline. In addition the
-- hash column is withheld from roles that never need it: the application only inserts it (lookups
-- happen inside the SECURITY DEFINER functions tema.check_access_code and tema.consume_access_code,
-- which run as the owner), and the read-only auditor has no use for it. Column-level SELECT replaces
-- the table-level grant; every other column stays readable as before. Row-level security is
-- unchanged.
--
-- Codes issued before this release were hashed with plain SHA-256 and no longer match: they must be
-- issued again (Stage 0 holds fictional data only). Down path: restore from backup (forward-only).

REVOKE SELECT ON tema.access_codes FROM tema_app, tema_auditor;
GRANT SELECT (id, company_id, code_hint, label, kind, max_uses, use_count, user_kind, max_confidentiality,
              locale, issued_by, expires_at, revoked_at, revoked_by, failed_attempts, locked_until, created_at)
  ON tema.access_codes TO tema_app, tema_auditor;

-- migrate:down
DO $$ BEGIN
  RAISE EXCEPTION 'forward-only migration: restore from backup (docs/OPERATIONS.md)';
END $$;
