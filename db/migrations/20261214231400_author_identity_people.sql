-- migrate:up
-- Who may read whom in tema.users (Stage 1, slice 1.4 review fixes; docs/plans/stage-1.md §B.4 "Author
-- identity", §C.2 topic.read_author_identity, slice 1.4 "Review fixes"; docs/security/stage-0-check.md
-- DL-F05).
--
-- users_app_read let every staff role read every person with a membership in a company where it holds a
-- staff role (tema.actor_staff_scope_user_ids, 20261212180000): a curator, a department member or the top
-- executive read the author's row (name, e-mail, sponsor) and so resolved the author ID that a topic, a
-- transition or a card text carries, outside the logged conflict step. §B.4 gives the author's identity to
-- the protocol office and the auditor (topic.read_author_identity, logged) and to a decider at the
-- conflict step (tema.conflict_parties, SECURITY DEFINER, logged), nobody else.
--
-- 1. tema.actor_visible_user_ids(): the people the actor may read, computed once per statement:
--    - in the companies (and below) where the actor is protocol office or auditor: every member, authors
--      included (they hold topic.read_author_identity and manage memberships and access codes);
--    - in the companies (and below) where the actor holds another staff role (curator, department
--      member, top executive, finance confirmer): the members who hold a staff role there, not those
--      whose only membership is the author role.
--    The actor always reads their own row (the policy). An author reads only themself, as before.
-- 2. users_app_read uses it. tema.actor_staff_scope_user_ids is no longer used by a policy and is dropped
--    (no code calls it). A person who is both an author and a staff member stays visible to their staff
--    colleagues as a colleague.
--
-- What stays open (security fix round after Stage 1, DL-F05 in docs/security/stage-0-check.md): tema_app
-- still reads the author's user ID as an opaque value through tema.topics.author_id,
-- tema.stage_transitions.actor_id (the author's rows), tema.topic_card_versions.created_by,
-- tema.content_texts.created_by (card originals), tema.memberships and the issuer's access-code
-- redemptions. Without the users row the ID names nobody, but it links one author's topics together.
-- The fix planned for that round: column grants without those columns and SECURITY DEFINER accessors.
--
-- Down path: restore from backup (forward-only).

CREATE FUNCTION tema.actor_visible_user_ids() RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, tema AS $$
  SELECT coalesce(array_agg(DISTINCT m.user_id), '{}')
    FROM tema.memberships m
   WHERE m.company_id = ANY (tema.actor_role_company_ids(ARRAY['protocol_office', 'auditor']))
      OR (m.role_code <> 'author'
          AND m.company_id = ANY (tema.actor_role_company_ids(
                ARRAY(SELECT r.code FROM tema.roles r WHERE r.code NOT IN ('author', 'protocol_office', 'auditor')))))
$$;
COMMENT ON FUNCTION tema.actor_visible_user_ids() IS
  'People the actor may read in tema.users: every member where the actor is protocol office or auditor, staff members where the actor holds another staff role (slice 1.4 review)';
REVOKE ALL ON FUNCTION tema.actor_visible_user_ids() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tema.actor_visible_user_ids() TO tema_app;

ALTER POLICY users_app_read ON tema.users
  USING (id = (SELECT tema.actor_id()) OR id = ANY ((SELECT tema.actor_visible_user_ids())::uuid[]));

DROP FUNCTION tema.actor_staff_scope_user_ids();

-- migrate:down
DO $$ BEGIN
  RAISE EXCEPTION 'forward-only migration: restore from backup (docs/OPERATIONS.md)';
END $$;
