-- migrate:up
-- Work calendar versions (docs/plans/stage-1.md slice 1.1, §B "Dictionary and config changes",
-- §D WorkCalendar): tema.config_versions.kind gains 'calendar'. A calendar version stores the holiday
-- and working-day exceptions, draft — to be approved, and goes through the same proposal and approval
-- as a settings version: the same insert-only rule, the same policies, self-approval refused.
-- tema.effective_settings and tema.ai_switches read kind 'settings' only, so nothing changes for them.
--
-- The CHECK is replaced, not dropped: every stored row ('settings') passes the new one. The table is
-- small (one row per proposal); the brief exclusive lock while the CHECK is validated is acceptable.
-- Down path: restore from backup (forward-only).

ALTER TABLE tema.config_versions DROP CONSTRAINT config_versions_kind_check;
ALTER TABLE tema.config_versions ADD CONSTRAINT config_versions_kind_check CHECK (kind IN ('settings', 'calendar'));

-- migrate:down
DO $$ BEGIN
  RAISE EXCEPTION 'forward-only migration: restore from backup (docs/OPERATIONS.md)';
END $$;
