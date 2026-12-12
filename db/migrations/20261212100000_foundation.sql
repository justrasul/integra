-- migrate:up
-- Foundation schema for Stage 0: organisation, people and access, authentication tables,
-- access codes, configuration and dictionaries, audit log.
-- Model: docs/DATA_MODEL.md. Permissions: docs/adr/0006-permissions.md. Log: docs/adr/0007-audit-log.md.
-- Down path: restore from backup (forward-only migrations).

CREATE SCHEMA tema;
CREATE SCHEMA audit;

REVOKE ALL ON SCHEMA tema FROM PUBLIC;
REVOKE ALL ON SCHEMA audit FROM PUBLIC;
GRANT USAGE ON SCHEMA tema TO tema_app, tema_auth, tema_auditor;
GRANT USAGE ON SCHEMA audit TO tema_app, tema_auth, tema_auditor;

-- ---------------------------------------------------------------------------------------------
-- Generic helpers
-- ---------------------------------------------------------------------------------------------

-- Rejects UPDATE, DELETE and TRUNCATE on insert-only tables. Always on, including for the owner.
CREATE FUNCTION tema.reject_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'table %.% is insert-only', TG_TABLE_SCHEMA, TG_TABLE_NAME
    USING ERRCODE = 'insufficient_privilege';
END $$;

CREATE FUNCTION tema.touch_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END $$;

-- Localised names are objects with at least an English entry: {"en": "...", "ru": "...", "kk": "..."}.
CREATE FUNCTION tema.is_i18n_name(v jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT jsonb_typeof(v) = 'object'
     AND jsonb_typeof(v -> 'en') = 'string'
     AND length(trim(v ->> 'en')) > 0
$$;

-- ---------------------------------------------------------------------------------------------
-- Organisation
-- ---------------------------------------------------------------------------------------------

CREATE TABLE tema.companies (
  id          uuid PRIMARY KEY DEFAULT uuidv7(),
  code        text NOT NULL UNIQUE CHECK (code ~ '^[a-z0-9][a-z0-9-]{1,40}$'),
  name_i18n   jsonb NOT NULL CHECK (tema.is_i18n_name(name_i18n)),
  parent_id   uuid REFERENCES tema.companies (id),
  active      boolean NOT NULL DEFAULT true,
  revision    integer NOT NULL DEFAULT 1,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (parent_id IS NULL OR parent_id <> id)
);
-- Exactly one root: the holding itself. Holding-wide records and log entries belong to it.
CREATE UNIQUE INDEX companies_single_root ON tema.companies ((true)) WHERE parent_id IS NULL;

-- ---------------------------------------------------------------------------------------------
-- People. tema.users doubles as the authentication library's user table (column names mapped).
-- ---------------------------------------------------------------------------------------------

CREATE TABLE tema.users (
  id                  uuid PRIMARY KEY DEFAULT uuidv7(),
  display_name        text NOT NULL CHECK (length(trim(display_name)) BETWEEN 1 AND 200),
  email               text NOT NULL UNIQUE CHECK (email = lower(email)),
  email_verified      boolean NOT NULL DEFAULT false,
  image               text,
  two_factor_enabled  boolean NOT NULL DEFAULT false,
  kind                text NOT NULL DEFAULT 'external' CHECK (kind IN ('external', 'employee')),
  locale              text NOT NULL DEFAULT 'en' CHECK (locale ~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$'),
  time_zone           text NOT NULL DEFAULT 'Asia/Almaty',
  status              text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'blocked', 'anonymised')),
  level               text NOT NULL DEFAULT 'newcomer' CHECK (level IN ('newcomer', 'trusted', 'partner')),
  sso_subject         text UNIQUE,
  sponsor_id          uuid REFERENCES tema.users (id),
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE tema.roles (
  code       text PRIMARY KEY,
  name_i18n  jsonb NOT NULL CHECK (tema.is_i18n_name(name_i18n))
);

INSERT INTO tema.roles (code, name_i18n) VALUES
  ('author',            '{"en": "Author", "ru": "Автор", "kk": "Автор"}'),
  ('top_executive',     '{"en": "Top executive", "ru": "Первый руководитель", "kk": "Бірінші басшы"}'),
  ('curator',           '{"en": "Curator", "ru": "Куратор", "kk": "Куратор"}'),
  ('department_member', '{"en": "Department member", "ru": "Сотрудник департамента", "kk": "Департамент қызметкері"}'),
  ('protocol_office',   '{"en": "Protocol office", "ru": "Аппарат", "kk": "Аппарат"}'),
  ('auditor',           '{"en": "Auditor", "ru": "Аудитор", "kk": "Аудитор"}'),
  ('finance_confirmer', '{"en": "Finance confirmer", "ru": "Финансовый контролёр", "kk": "Қаржы бақылаушысы"}');

CREATE TABLE tema.business_lines (
  id                  uuid PRIMARY KEY DEFAULT uuidv7(),
  company_id          uuid NOT NULL REFERENCES tema.companies (id),
  code                text NOT NULL CHECK (code ~ '^[a-z0-9][a-z0-9-]{1,40}$'),
  name_i18n           jsonb NOT NULL CHECK (tema.is_i18n_name(name_i18n)),
  default_curator_id  uuid REFERENCES tema.users (id),
  active              boolean NOT NULL DEFAULT true,
  revision            integer NOT NULL DEFAULT 1,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, code),
  UNIQUE (company_id, id)
);

CREATE TABLE tema.departments (
  id            uuid PRIMARY KEY DEFAULT uuidv7(),
  company_id    uuid NOT NULL REFERENCES tema.companies (id),
  code          text NOT NULL CHECK (code ~ '^[a-z0-9][a-z0-9-]{1,40}$'),
  name_i18n     jsonb NOT NULL CHECK (tema.is_i18n_name(name_i18n)),
  head_user_id  uuid REFERENCES tema.users (id),
  active        boolean NOT NULL DEFAULT true,
  revision      integer NOT NULL DEFAULT 1,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, code),
  UNIQUE (company_id, id)
);

-- User x role x scope. A membership in a parent company covers its descendants.
CREATE TABLE tema.memberships (
  id                   uuid PRIMARY KEY DEFAULT uuidv7(),
  user_id              uuid NOT NULL REFERENCES tema.users (id),
  role_code            text NOT NULL REFERENCES tema.roles (code),
  company_id           uuid NOT NULL REFERENCES tema.companies (id),
  business_line_id     uuid,
  department_id        uuid,
  max_confidentiality  smallint NOT NULL DEFAULT 1 CHECK (max_confidentiality BETWEEN 1 AND 3),
  valid_from           timestamptz NOT NULL DEFAULT now(),
  valid_to             timestamptz,
  granted_by           uuid REFERENCES tema.users (id),
  created_at           timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (company_id, business_line_id) REFERENCES tema.business_lines (company_id, id),
  FOREIGN KEY (company_id, department_id) REFERENCES tema.departments (company_id, id),
  CHECK (valid_to IS NULL OR valid_to > valid_from)
);
CREATE INDEX memberships_user_idx ON tema.memberships (user_id);
CREATE INDEX memberships_company_idx ON tema.memberships (company_id);

-- Memberships are ended, never edited: only valid_to may change, and only from NULL.
CREATE FUNCTION tema.memberships_only_end() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'memberships are ended with valid_to, not deleted' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.valid_to IS NOT NULL
     OR (to_jsonb(NEW) - 'valid_to') IS DISTINCT FROM (to_jsonb(OLD) - 'valid_to') THEN
    RAISE EXCEPTION 'only valid_to of an open membership may change' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER memberships_only_end BEFORE UPDATE OR DELETE ON tema.memberships
  FOR EACH ROW EXECUTE FUNCTION tema.memberships_only_end();

CREATE TABLE tema.consents (
  id            uuid PRIMARY KEY DEFAULT uuidv7(),
  user_id       uuid NOT NULL REFERENCES tema.users (id),
  purpose       text NOT NULL CHECK (purpose IN ('personal_data', 'ai_processing')),
  granted       boolean NOT NULL,
  text_version  text NOT NULL,
  locale        text NOT NULL,
  channel       text NOT NULL CHECK (channel IN ('web', 'whatsapp', 'email', 'telegram')),
  given_at      timestamptz NOT NULL DEFAULT now(),
  withdrawn_at  timestamptz
);
CREATE INDEX consents_user_idx ON tema.consents (user_id);

-- ---------------------------------------------------------------------------------------------
-- Actor context and row-level security helpers.
--
-- The application sets only `tema.actor_id` for the transaction (SET LOCAL). Everything else is
-- derived here from memberships, so a bug in application code cannot widen an actor's scope.
-- ---------------------------------------------------------------------------------------------

CREATE FUNCTION tema.actor_id() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('tema.actor_id', true), '')::uuid
$$;

-- Companies the actor may see: companies of active memberships and all their descendants.
CREATE FUNCTION tema.actor_company_ids() RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, tema AS $$
  WITH RECURSIVE scope(id) AS (
    SELECT m.company_id
      FROM tema.memberships m
      JOIN tema.users u ON u.id = m.user_id AND u.status = 'active'
     WHERE m.user_id = tema.actor_id()
       AND m.valid_from <= now()
       AND (m.valid_to IS NULL OR m.valid_to > now())
    UNION
    SELECT c.id FROM tema.companies c JOIN scope s ON c.parent_id = s.id
  )
  SELECT coalesce(array_agg(DISTINCT id), '{}'::uuid[]) FROM scope
$$;

CREATE FUNCTION tema.actor_has_role(p_role text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, tema AS $$
  SELECT EXISTS (
    SELECT 1 FROM tema.memberships m
      JOIN tema.users u ON u.id = m.user_id AND u.status = 'active'
     WHERE m.user_id = tema.actor_id() AND m.role_code = p_role
       AND m.valid_from <= now() AND (m.valid_to IS NULL OR m.valid_to > now())
  )
$$;

-- Highest confidentiality level the actor may read in a company (0 = none).
CREATE FUNCTION tema.actor_max_level(p_company_id uuid) RETURNS smallint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, tema AS $$
  WITH RECURSIVE ancestors(id) AS (
    SELECT p_company_id
    UNION
    SELECT c.parent_id FROM tema.companies c JOIN ancestors a ON c.id = a.id WHERE c.parent_id IS NOT NULL
  )
  SELECT coalesce(max(m.max_confidentiality), 0)::smallint
    FROM tema.memberships m
    JOIN tema.users u ON u.id = m.user_id AND u.status = 'active'
   WHERE m.user_id = tema.actor_id()
     AND m.company_id IN (SELECT id FROM ancestors)
     AND m.valid_from <= now() AND (m.valid_to IS NULL OR m.valid_to > now())
$$;

CREATE FUNCTION tema.holding_id() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, tema AS $$
  SELECT id FROM tema.companies WHERE parent_id IS NULL
$$;

-- A user is visible to the actor if it is the actor, or shares a company in the actor's scope.
CREATE FUNCTION tema.user_visible(p_user_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, tema AS $$
  SELECT p_user_id = tema.actor_id()
      OR EXISTS (
        SELECT 1 FROM tema.memberships m
         WHERE m.user_id = p_user_id
           AND m.company_id = ANY (tema.actor_company_ids())
      )
$$;

REVOKE ALL ON FUNCTION tema.actor_company_ids(), tema.actor_has_role(text), tema.actor_max_level(uuid),
  tema.holding_id(), tema.user_visible(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tema.actor_id(), tema.actor_company_ids(), tema.actor_has_role(text),
  tema.actor_max_level(uuid), tema.holding_id(), tema.user_visible(uuid), tema.is_i18n_name(jsonb)
  TO tema_app, tema_auth, tema_auditor;

-- ---------------------------------------------------------------------------------------------
-- Authentication library tables. Only tema_auth may touch them; tema_app has no grants at all,
-- so password hashes, sessions and second-factor secrets are out of the application role's reach.
-- ---------------------------------------------------------------------------------------------

CREATE TABLE tema.auth_sessions (
  id          uuid PRIMARY KEY DEFAULT uuidv7(),
  user_id     uuid NOT NULL REFERENCES tema.users (id) ON DELETE CASCADE,
  token       text NOT NULL UNIQUE,
  expires_at  timestamptz NOT NULL,
  ip_address  text,
  user_agent  text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX auth_sessions_user_idx ON tema.auth_sessions (user_id);

CREATE TABLE tema.auth_accounts (
  id                        uuid PRIMARY KEY DEFAULT uuidv7(),
  user_id                   uuid NOT NULL REFERENCES tema.users (id) ON DELETE CASCADE,
  account_id                text NOT NULL,
  provider_id               text NOT NULL,
  access_token              text,
  refresh_token             text,
  id_token                  text,
  access_token_expires_at   timestamptz,
  refresh_token_expires_at  timestamptz,
  scope                     text,
  password                  text,
  created_at                timestamptz NOT NULL DEFAULT now(),
  updated_at                timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX auth_accounts_user_idx ON tema.auth_accounts (user_id);

CREATE TABLE tema.auth_verifications (
  id          uuid PRIMARY KEY DEFAULT uuidv7(),
  identifier  text NOT NULL,
  value       text NOT NULL,
  expires_at  timestamptz NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX auth_verifications_identifier_idx ON tema.auth_verifications (identifier);

CREATE TABLE tema.auth_two_factors (
  id                         uuid PRIMARY KEY DEFAULT uuidv7(),
  user_id                    uuid NOT NULL REFERENCES tema.users (id) ON DELETE CASCADE,
  secret                     text NOT NULL,
  backup_codes               text NOT NULL,
  verified                   boolean,
  failed_verification_count  integer,
  locked_until               timestamptz
);
CREATE INDEX auth_two_factors_user_idx ON tema.auth_two_factors (user_id);
CREATE INDEX auth_two_factors_secret_idx ON tema.auth_two_factors (secret);

CREATE TABLE tema.auth_passkeys (
  id             uuid PRIMARY KEY DEFAULT uuidv7(),
  user_id        uuid NOT NULL REFERENCES tema.users (id) ON DELETE CASCADE,
  name           text,
  public_key     text NOT NULL,
  credential_id  text NOT NULL,
  counter        integer NOT NULL,
  device_type    text NOT NULL,
  backed_up      boolean NOT NULL,
  transports     text,
  aaguid         text,
  created_at     timestamptz DEFAULT now()
);
CREATE INDEX auth_passkeys_user_idx ON tema.auth_passkeys (user_id);
CREATE INDEX auth_passkeys_credential_idx ON tema.auth_passkeys (credential_id);

-- ---------------------------------------------------------------------------------------------
-- Access codes (ADR 0010): invitations, not passwords. Only a SHA-256 hash of the code is stored.
-- ---------------------------------------------------------------------------------------------

CREATE TABLE tema.access_codes (
  id                   uuid PRIMARY KEY DEFAULT uuidv7(),
  company_id           uuid NOT NULL REFERENCES tema.companies (id),
  code_hash            text NOT NULL UNIQUE CHECK (code_hash ~ '^[0-9a-f]{64}$'),
  code_hint            text NOT NULL CHECK (length(code_hint) BETWEEN 2 AND 8),
  label                text NOT NULL CHECK (length(trim(label)) BETWEEN 1 AND 200),
  kind                 text NOT NULL DEFAULT 'single' CHECK (kind IN ('single', 'multi')),
  max_uses             integer NOT NULL DEFAULT 1 CHECK (max_uses BETWEEN 1 AND 10000),
  use_count            integer NOT NULL DEFAULT 0,
  user_kind            text NOT NULL DEFAULT 'external' CHECK (user_kind IN ('external', 'employee')),
  max_confidentiality  smallint NOT NULL DEFAULT 1 CHECK (max_confidentiality BETWEEN 1 AND 3),
  locale               text,
  issued_by            uuid NOT NULL REFERENCES tema.users (id),
  expires_at           timestamptz NOT NULL,
  revoked_at           timestamptz,
  revoked_by           uuid REFERENCES tema.users (id),
  failed_attempts      integer NOT NULL DEFAULT 0,
  locked_until         timestamptz,
  created_at           timestamptz NOT NULL DEFAULT now(),
  CHECK (kind = 'multi' OR max_uses = 1),
  CHECK (use_count BETWEEN 0 AND max_uses),
  CHECK (expires_at > created_at),
  CHECK ((revoked_at IS NULL) = (revoked_by IS NULL))
);
CREATE INDEX access_codes_company_idx ON tema.access_codes (company_id);

CREATE TABLE tema.access_code_redemptions (
  id              uuid PRIMARY KEY DEFAULT uuidv7(),
  access_code_id  uuid NOT NULL REFERENCES tema.access_codes (id),
  company_id      uuid NOT NULL REFERENCES tema.companies (id),
  user_id         uuid NOT NULL REFERENCES tema.users (id),
  redeemed_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (access_code_id, user_id)
);
CREATE TRIGGER access_code_redemptions_insert_only BEFORE UPDATE OR DELETE ON tema.access_code_redemptions
  FOR EACH ROW EXECUTE FUNCTION tema.reject_change();

-- ---------------------------------------------------------------------------------------------
-- Configuration (versioned, insert-only) and dictionaries (current rows + insert-only revisions).
-- ---------------------------------------------------------------------------------------------

CREATE TABLE tema.config_versions (
  id          uuid PRIMARY KEY DEFAULT uuidv7(),
  kind        text NOT NULL CHECK (kind IN ('settings')),
  company_id  uuid REFERENCES tema.companies (id),
  version     integer NOT NULL CHECK (version >= 1),
  content     jsonb NOT NULL CHECK (jsonb_typeof(content) = 'object'),
  note        text,
  created_by  uuid REFERENCES tema.users (id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE NULLS NOT DISTINCT (kind, company_id, version)
);
CREATE TRIGGER config_versions_insert_only BEFORE UPDATE OR DELETE ON tema.config_versions
  FOR EACH ROW EXECUTE FUNCTION tema.reject_change();

CREATE TABLE tema.config_approvals (
  id                 uuid PRIMARY KEY DEFAULT uuidv7(),
  config_version_id  uuid NOT NULL UNIQUE REFERENCES tema.config_versions (id),
  approved_by        uuid NOT NULL REFERENCES tema.users (id),
  approved_at        timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER config_approvals_insert_only BEFORE UPDATE OR DELETE ON tema.config_approvals
  FOR EACH ROW EXECUTE FUNCTION tema.reject_change();

CREATE TABLE tema.stages (
  id           uuid PRIMARY KEY DEFAULT uuidv7(),
  code         text NOT NULL UNIQUE CHECK (code ~ '^[a-z0-9][a-z0-9_]{1,40}$'),
  name_i18n    jsonb NOT NULL CHECK (tema.is_i18n_name(name_i18n)),
  sort_order   integer NOT NULL,
  is_terminal  boolean NOT NULL DEFAULT false,
  active       boolean NOT NULL DEFAULT true,
  revision     integer NOT NULL DEFAULT 1,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE tema.slas (
  id                uuid PRIMARY KEY DEFAULT uuidv7(),
  stage_id          uuid NOT NULL REFERENCES tema.stages (id),
  company_id        uuid REFERENCES tema.companies (id),
  duration_value    integer NOT NULL CHECK (duration_value > 0),
  duration_unit     text NOT NULL CHECK (duration_unit IN ('minutes', 'working_days', 'calendar_days')),
  escalate_to_role  text REFERENCES tema.roles (code),
  active            boolean NOT NULL DEFAULT true,
  revision          integer NOT NULL DEFAULT 1,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE NULLS NOT DISTINCT (stage_id, company_id)
);

CREATE TABLE tema.rejection_reasons (
  id                 uuid PRIMARY KEY DEFAULT uuidv7(),
  company_id         uuid REFERENCES tema.companies (id),
  code               text NOT NULL CHECK (code ~ '^[a-z0-9][a-z0-9_]{1,40}$'),
  name_i18n          jsonb NOT NULL CHECK (tema.is_i18n_name(name_i18n)),
  visible_to_author  boolean NOT NULL DEFAULT true,
  sort_order         integer NOT NULL DEFAULT 0,
  active             boolean NOT NULL DEFAULT true,
  revision           integer NOT NULL DEFAULT 1,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE NULLS NOT DISTINCT (company_id, code)
);

-- Full state of every dictionary row at every revision, so any past configuration can be rebuilt.
CREATE TABLE tema.dictionary_revisions (
  id          uuid PRIMARY KEY DEFAULT uuidv7(),
  kind        text NOT NULL CHECK (kind IN ('company', 'business_line', 'department', 'stage', 'sla', 'rejection_reason')),
  entity_id   uuid NOT NULL,
  company_id  uuid REFERENCES tema.companies (id),
  revision    integer NOT NULL CHECK (revision >= 1),
  data        jsonb NOT NULL,
  changed_by  uuid REFERENCES tema.users (id),
  changed_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (kind, entity_id, revision)
);
CREATE TRIGGER dictionary_revisions_insert_only BEFORE UPDATE OR DELETE ON tema.dictionary_revisions
  FOR EACH ROW EXECUTE FUNCTION tema.reject_change();

CREATE TRIGGER companies_touch BEFORE UPDATE ON tema.companies FOR EACH ROW EXECUTE FUNCTION tema.touch_updated_at();
CREATE TRIGGER users_touch BEFORE UPDATE ON tema.users FOR EACH ROW EXECUTE FUNCTION tema.touch_updated_at();
CREATE TRIGGER business_lines_touch BEFORE UPDATE ON tema.business_lines FOR EACH ROW EXECUTE FUNCTION tema.touch_updated_at();
CREATE TRIGGER departments_touch BEFORE UPDATE ON tema.departments FOR EACH ROW EXECUTE FUNCTION tema.touch_updated_at();
CREATE TRIGGER stages_touch BEFORE UPDATE ON tema.stages FOR EACH ROW EXECUTE FUNCTION tema.touch_updated_at();
CREATE TRIGGER slas_touch BEFORE UPDATE ON tema.slas FOR EACH ROW EXECUTE FUNCTION tema.touch_updated_at();
CREATE TRIGGER rejection_reasons_touch BEFORE UPDATE ON tema.rejection_reasons FOR EACH ROW EXECUTE FUNCTION tema.touch_updated_at();

-- Dictionary rows are retired (active = false), never deleted: history and references must survive.
CREATE TRIGGER companies_no_delete BEFORE DELETE ON tema.companies FOR EACH ROW EXECUTE FUNCTION tema.reject_change();
CREATE TRIGGER business_lines_no_delete BEFORE DELETE ON tema.business_lines FOR EACH ROW EXECUTE FUNCTION tema.reject_change();
CREATE TRIGGER departments_no_delete BEFORE DELETE ON tema.departments FOR EACH ROW EXECUTE FUNCTION tema.reject_change();
CREATE TRIGGER stages_no_delete BEFORE DELETE ON tema.stages FOR EACH ROW EXECUTE FUNCTION tema.reject_change();
CREATE TRIGGER slas_no_delete BEFORE DELETE ON tema.slas FOR EACH ROW EXECUTE FUNCTION tema.reject_change();
CREATE TRIGGER rejection_reasons_no_delete BEFORE DELETE ON tema.rejection_reasons FOR EACH ROW EXECUTE FUNCTION tema.reject_change();

-- ---------------------------------------------------------------------------------------------
-- Audit log (ADR 0007): decisions lane, hash-chained per company; reads lane, sealed in batches;
-- anchors for external witnesses.
-- ---------------------------------------------------------------------------------------------

CREATE TABLE audit.chain_heads (
  company_id  uuid PRIMARY KEY REFERENCES tema.companies (id),
  seq         bigint NOT NULL,
  hash        text NOT NULL
);

CREATE TABLE audit.entries (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  company_id     uuid NOT NULL REFERENCES tema.companies (id),
  seq            bigint NOT NULL CHECK (seq >= 1),
  at             timestamptz NOT NULL,
  at_text        text NOT NULL,
  actor_id       uuid,
  actor_role     text,
  action         text NOT NULL CHECK (action ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$'),
  entry_version  integer NOT NULL CHECK (entry_version >= 1),
  subject_type   text,
  subject_id     text,
  before         jsonb,
  after          jsonb,
  request_id     text,
  body           text NOT NULL,
  prev_hash      text NOT NULL CHECK (prev_hash ~ '^[0-9a-f]{64}$'),
  hash           text NOT NULL CHECK (hash ~ '^[0-9a-f]{64}$'),
  UNIQUE (company_id, seq)
);
CREATE INDEX audit_entries_subject_idx ON audit.entries (subject_type, subject_id);
CREATE INDEX audit_entries_actor_idx ON audit.entries (actor_id);

CREATE TRIGGER entries_insert_only BEFORE UPDATE OR DELETE ON audit.entries
  FOR EACH ROW EXECUTE FUNCTION tema.reject_change();
CREATE TRIGGER entries_no_truncate BEFORE TRUNCATE ON audit.entries
  FOR EACH STATEMENT EXECUTE FUNCTION tema.reject_change();

-- Appends one entry to the company's chain. `p_body` is the RFC 8785 canonical JSON of the entry,
-- produced by the application; the structured columns are derived from it, never passed separately.
--   hash = sha256( prev_hash || '|' || seq || '|' || at_text || '|' || body )   (hex, UTF-8)
CREATE FUNCTION audit.append(p_body text) RETURNS TABLE (entry_id bigint, seq bigint, hash text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, audit, tema AS $$
DECLARE
  b          jsonb := p_body::jsonb;
  v_company  uuid;
  v_prev     text;
  v_seq      bigint;
  v_at       timestamptz := clock_timestamp();
  v_at_text  text;
  v_hash     text;
  v_id       bigint;
BEGIN
  IF jsonb_typeof(b) <> 'object' THEN
    RAISE EXCEPTION 'audit body must be a JSON object';
  END IF;
  IF (b ->> 'company_id') IS NULL OR (b ->> 'action') IS NULL OR (b ->> 'v') IS NULL THEN
    RAISE EXCEPTION 'audit body needs company_id, action and v';
  END IF;
  v_company := (b ->> 'company_id')::uuid;

  INSERT INTO audit.chain_heads AS h (company_id, seq, hash)
  VALUES (v_company, 0, repeat('0', 64))
  ON CONFLICT (company_id) DO NOTHING;

  SELECT h.seq, h.hash INTO v_seq, v_prev FROM audit.chain_heads h WHERE h.company_id = v_company FOR UPDATE;
  v_seq := v_seq + 1;
  v_at_text := to_char(v_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"');
  v_hash := encode(sha256(convert_to(v_prev || '|' || v_seq::text || '|' || v_at_text || '|' || p_body, 'UTF8')), 'hex');

  INSERT INTO audit.entries (company_id, seq, at, at_text, actor_id, actor_role, action, entry_version,
                             subject_type, subject_id, before, after, request_id, body, prev_hash, hash)
  VALUES (v_company, v_seq, v_at, v_at_text,
          nullif(b ->> 'actor_id', '')::uuid, b ->> 'actor_role', b ->> 'action', (b ->> 'v')::integer,
          b ->> 'subject_type', b ->> 'subject_id', b -> 'before', b -> 'after', b ->> 'request_id',
          p_body, v_prev, v_hash)
  RETURNING id INTO v_id;

  UPDATE audit.chain_heads h SET seq = v_seq, hash = v_hash WHERE h.company_id = v_company;
  RETURN QUERY SELECT v_id, v_seq, v_hash;
END $$;

REVOKE ALL ON FUNCTION audit.append(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION audit.append(text) TO tema_app, tema_auth;

-- Reads lane: card and attachment views, written cheaply and sealed into Merkle batches later.
CREATE TABLE audit.read_batches (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  company_id   uuid NOT NULL REFERENCES tema.companies (id),
  first_id     bigint NOT NULL,
  last_id      bigint NOT NULL,
  leaf_count   integer NOT NULL CHECK (leaf_count >= 1),
  merkle_root  text NOT NULL CHECK (merkle_root ~ '^[0-9a-f]{64}$'),
  sealed_at    timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (last_id >= first_id)
);
CREATE TRIGGER read_batches_insert_only BEFORE UPDATE OR DELETE ON audit.read_batches
  FOR EACH ROW EXECUTE FUNCTION tema.reject_change();

CREATE TABLE audit.read_events (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  company_id    uuid NOT NULL REFERENCES tema.companies (id),
  at            timestamptz NOT NULL DEFAULT clock_timestamp(),
  actor_id      uuid NOT NULL,
  actor_role    text,
  subject_type  text NOT NULL,
  subject_id    text NOT NULL,
  scope         text,
  request_id    text
);
CREATE INDEX read_events_company_idx ON audit.read_events (company_id, id);
CREATE TRIGGER read_events_insert_only BEFORE UPDATE OR DELETE ON audit.read_events
  FOR EACH ROW EXECUTE FUNCTION tema.reject_change();

-- Anchors: periodic checkpoints of every chain head and read batch, sent to external witnesses.
CREATE TABLE audit.anchors (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  created_at       timestamptz NOT NULL DEFAULT clock_timestamp(),
  body             text NOT NULL,
  root_hash        text NOT NULL CHECK (root_hash ~ '^[0-9a-f]{64}$'),
  short_code       text NOT NULL,
  witness_results  jsonb NOT NULL DEFAULT '[]'::jsonb
);
CREATE TRIGGER anchors_insert_only BEFORE UPDATE OR DELETE ON audit.anchors
  FOR EACH ROW EXECUTE FUNCTION tema.reject_change();

-- Chain heads for checkpointing (hashes only, no content).
CREATE FUNCTION audit.current_heads() RETURNS TABLE (company_id uuid, seq bigint, hash text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, audit AS $$
  SELECT h.company_id, h.seq, h.hash FROM audit.chain_heads h ORDER BY h.company_id
$$;
REVOKE ALL ON FUNCTION audit.current_heads() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION audit.current_heads() TO tema_app, tema_auditor;

-- ---------------------------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------------------------

GRANT SELECT ON tema.companies, tema.roles, tema.business_lines, tema.departments, tema.stages, tema.slas,
  tema.rejection_reasons, tema.config_versions, tema.config_approvals, tema.dictionary_revisions
  TO tema_app;
GRANT INSERT, UPDATE ON tema.companies, tema.business_lines, tema.departments, tema.stages, tema.slas,
  tema.rejection_reasons TO tema_app;
GRANT INSERT ON tema.config_versions, tema.config_approvals, tema.dictionary_revisions TO tema_app;

GRANT SELECT ON tema.users TO tema_app;
GRANT UPDATE (display_name, locale, time_zone, status, level, kind, sponsor_id) ON tema.users TO tema_app;
GRANT SELECT, INSERT ON tema.memberships TO tema_app;
GRANT UPDATE (valid_to) ON tema.memberships TO tema_app;
GRANT SELECT, INSERT ON tema.consents TO tema_app;
GRANT UPDATE (withdrawn_at) ON tema.consents TO tema_app;
GRANT SELECT, INSERT ON tema.access_codes TO tema_app;
GRANT UPDATE (use_count, revoked_at, revoked_by, failed_attempts, locked_until) ON tema.access_codes TO tema_app;
GRANT SELECT, INSERT ON tema.access_code_redemptions TO tema_app;

GRANT SELECT ON audit.entries, audit.read_batches, audit.anchors TO tema_app;
GRANT INSERT ON audit.read_events TO tema_app;
GRANT SELECT ON audit.read_events TO tema_app;
-- Read batches and anchors are written only through SECURITY DEFINER functions of the audit module.

-- The authentication role: users and auth_* tables only.
GRANT SELECT, INSERT, UPDATE, DELETE ON tema.users, tema.auth_sessions, tema.auth_accounts,
  tema.auth_verifications, tema.auth_two_factors, tema.auth_passkeys TO tema_auth;

-- The auditor: read everything except authentication secrets.
GRANT SELECT ON ALL TABLES IN SCHEMA audit TO tema_auditor;
GRANT SELECT ON tema.companies, tema.roles, tema.business_lines, tema.departments, tema.memberships,
  tema.stages, tema.slas, tema.rejection_reasons, tema.config_versions, tema.config_approvals,
  tema.dictionary_revisions, tema.access_codes, tema.access_code_redemptions TO tema_auditor;

-- ---------------------------------------------------------------------------------------------
-- Row-level security. tema_app sees only what its actor's memberships allow; tema_auth and
-- tema_auditor have their own explicit policies. The owner (migrations) is not subject to RLS.
-- ---------------------------------------------------------------------------------------------

ALTER TABLE tema.companies ENABLE ROW LEVEL SECURITY;
CREATE POLICY companies_app_read ON tema.companies FOR SELECT TO tema_app
  USING (id = ANY ((SELECT tema.actor_company_ids())::uuid[]));
CREATE POLICY companies_app_write ON tema.companies FOR INSERT TO tema_app
  WITH CHECK (parent_id = ANY ((SELECT tema.actor_company_ids())::uuid[]) AND (SELECT tema.actor_has_role('protocol_office')));
CREATE POLICY companies_app_update ON tema.companies FOR UPDATE TO tema_app
  USING (id = ANY ((SELECT tema.actor_company_ids())::uuid[]) AND (SELECT tema.actor_has_role('protocol_office')))
  WITH CHECK (id = ANY ((SELECT tema.actor_company_ids())::uuid[]));
CREATE POLICY companies_auditor ON tema.companies FOR SELECT TO tema_auditor USING (true);

ALTER TABLE tema.roles ENABLE ROW LEVEL SECURITY;
CREATE POLICY roles_read ON tema.roles FOR SELECT TO tema_app, tema_auditor USING (true);

-- Company-scoped dictionaries.
ALTER TABLE tema.business_lines ENABLE ROW LEVEL SECURITY;
CREATE POLICY business_lines_app_read ON tema.business_lines FOR SELECT TO tema_app
  USING (company_id = ANY ((SELECT tema.actor_company_ids())::uuid[]));
CREATE POLICY business_lines_app_insert ON tema.business_lines FOR INSERT TO tema_app
  WITH CHECK (company_id = ANY ((SELECT tema.actor_company_ids())::uuid[]) AND (SELECT tema.actor_has_role('protocol_office')));
CREATE POLICY business_lines_app_update ON tema.business_lines FOR UPDATE TO tema_app
  USING (company_id = ANY ((SELECT tema.actor_company_ids())::uuid[]) AND (SELECT tema.actor_has_role('protocol_office')))
  WITH CHECK (company_id = ANY ((SELECT tema.actor_company_ids())::uuid[]));
CREATE POLICY business_lines_auditor ON tema.business_lines FOR SELECT TO tema_auditor USING (true);

ALTER TABLE tema.departments ENABLE ROW LEVEL SECURITY;
CREATE POLICY departments_app_read ON tema.departments FOR SELECT TO tema_app
  USING (company_id = ANY ((SELECT tema.actor_company_ids())::uuid[]));
CREATE POLICY departments_app_insert ON tema.departments FOR INSERT TO tema_app
  WITH CHECK (company_id = ANY ((SELECT tema.actor_company_ids())::uuid[]) AND (SELECT tema.actor_has_role('protocol_office')));
CREATE POLICY departments_app_update ON tema.departments FOR UPDATE TO tema_app
  USING (company_id = ANY ((SELECT tema.actor_company_ids())::uuid[]) AND (SELECT tema.actor_has_role('protocol_office')))
  WITH CHECK (company_id = ANY ((SELECT tema.actor_company_ids())::uuid[]));
CREATE POLICY departments_auditor ON tema.departments FOR SELECT TO tema_auditor USING (true);

-- Holding-wide dictionaries: readable by every signed-in actor, writable by the protocol office.
ALTER TABLE tema.stages ENABLE ROW LEVEL SECURITY;
CREATE POLICY stages_app_read ON tema.stages FOR SELECT TO tema_app USING ((SELECT tema.actor_id()) IS NOT NULL);
CREATE POLICY stages_app_insert ON tema.stages FOR INSERT TO tema_app
  WITH CHECK ((SELECT tema.actor_has_role('protocol_office')));
CREATE POLICY stages_app_update ON tema.stages FOR UPDATE TO tema_app
  USING ((SELECT tema.actor_has_role('protocol_office'))) WITH CHECK (true);
CREATE POLICY stages_auditor ON tema.stages FOR SELECT TO tema_auditor USING (true);

ALTER TABLE tema.slas ENABLE ROW LEVEL SECURITY;
CREATE POLICY slas_app_read ON tema.slas FOR SELECT TO tema_app
  USING ((SELECT tema.actor_id()) IS NOT NULL AND (company_id IS NULL OR company_id = ANY ((SELECT tema.actor_company_ids())::uuid[])));
CREATE POLICY slas_app_insert ON tema.slas FOR INSERT TO tema_app
  WITH CHECK ((SELECT tema.actor_has_role('protocol_office'))
              AND (company_id IS NULL OR company_id = ANY ((SELECT tema.actor_company_ids())::uuid[])));
CREATE POLICY slas_app_update ON tema.slas FOR UPDATE TO tema_app
  USING ((SELECT tema.actor_has_role('protocol_office'))
         AND (company_id IS NULL OR company_id = ANY ((SELECT tema.actor_company_ids())::uuid[])))
  WITH CHECK (company_id IS NULL OR company_id = ANY ((SELECT tema.actor_company_ids())::uuid[]));
CREATE POLICY slas_auditor ON tema.slas FOR SELECT TO tema_auditor USING (true);

ALTER TABLE tema.rejection_reasons ENABLE ROW LEVEL SECURITY;
CREATE POLICY rejection_reasons_app_read ON tema.rejection_reasons FOR SELECT TO tema_app
  USING ((SELECT tema.actor_id()) IS NOT NULL AND (company_id IS NULL OR company_id = ANY ((SELECT tema.actor_company_ids())::uuid[])));
CREATE POLICY rejection_reasons_app_insert ON tema.rejection_reasons FOR INSERT TO tema_app
  WITH CHECK ((SELECT tema.actor_has_role('protocol_office'))
              AND (company_id IS NULL OR company_id = ANY ((SELECT tema.actor_company_ids())::uuid[])));
CREATE POLICY rejection_reasons_app_update ON tema.rejection_reasons FOR UPDATE TO tema_app
  USING ((SELECT tema.actor_has_role('protocol_office'))
         AND (company_id IS NULL OR company_id = ANY ((SELECT tema.actor_company_ids())::uuid[])))
  WITH CHECK (company_id IS NULL OR company_id = ANY ((SELECT tema.actor_company_ids())::uuid[]));
CREATE POLICY rejection_reasons_auditor ON tema.rejection_reasons FOR SELECT TO tema_auditor USING (true);

ALTER TABLE tema.config_versions ENABLE ROW LEVEL SECURITY;
CREATE POLICY config_versions_app_read ON tema.config_versions FOR SELECT TO tema_app
  USING ((SELECT tema.actor_id()) IS NOT NULL AND (company_id IS NULL OR company_id = ANY ((SELECT tema.actor_company_ids())::uuid[])));
CREATE POLICY config_versions_app_insert ON tema.config_versions FOR INSERT TO tema_app
  WITH CHECK ((SELECT tema.actor_has_role('protocol_office')) AND created_by = (SELECT tema.actor_id())
              AND (company_id IS NULL OR company_id = ANY ((SELECT tema.actor_company_ids())::uuid[])));
CREATE POLICY config_versions_auditor ON tema.config_versions FOR SELECT TO tema_auditor USING (true);

-- Approval of a configuration version: by the top executive or protocol office, never by its author.
ALTER TABLE tema.config_approvals ENABLE ROW LEVEL SECURITY;
CREATE POLICY config_approvals_app_read ON tema.config_approvals FOR SELECT TO tema_app
  USING ((SELECT tema.actor_id()) IS NOT NULL);
CREATE POLICY config_approvals_app_insert ON tema.config_approvals FOR INSERT TO tema_app
  WITH CHECK (approved_by = (SELECT tema.actor_id())
              AND ((SELECT tema.actor_has_role('top_executive')) OR (SELECT tema.actor_has_role('protocol_office')))
              AND NOT EXISTS (SELECT 1 FROM tema.config_versions v
                               WHERE v.id = config_version_id AND v.created_by = (SELECT tema.actor_id())));
CREATE POLICY config_approvals_auditor ON tema.config_approvals FOR SELECT TO tema_auditor USING (true);

ALTER TABLE tema.dictionary_revisions ENABLE ROW LEVEL SECURITY;
CREATE POLICY dictionary_revisions_app_read ON tema.dictionary_revisions FOR SELECT TO tema_app
  USING ((SELECT tema.actor_id()) IS NOT NULL AND (company_id IS NULL OR company_id = ANY ((SELECT tema.actor_company_ids())::uuid[])));
CREATE POLICY dictionary_revisions_app_insert ON tema.dictionary_revisions FOR INSERT TO tema_app
  WITH CHECK ((SELECT tema.actor_has_role('protocol_office')) AND changed_by = (SELECT tema.actor_id())
              AND (company_id IS NULL OR company_id = ANY ((SELECT tema.actor_company_ids())::uuid[])));
CREATE POLICY dictionary_revisions_auditor ON tema.dictionary_revisions FOR SELECT TO tema_auditor USING (true);

-- People.
ALTER TABLE tema.users ENABLE ROW LEVEL SECURITY;
CREATE POLICY users_app_read ON tema.users FOR SELECT TO tema_app USING (tema.user_visible(id));
CREATE POLICY users_app_update ON tema.users FOR UPDATE TO tema_app
  USING (id = (SELECT tema.actor_id()) OR ((SELECT tema.actor_has_role('protocol_office')) AND tema.user_visible(id)))
  WITH CHECK (true);
CREATE POLICY users_auth_all ON tema.users FOR ALL TO tema_auth USING (true) WITH CHECK (true);

ALTER TABLE tema.memberships ENABLE ROW LEVEL SECURITY;
CREATE POLICY memberships_app_read ON tema.memberships FOR SELECT TO tema_app
  USING (user_id = (SELECT tema.actor_id()) OR company_id = ANY ((SELECT tema.actor_company_ids())::uuid[]));
CREATE POLICY memberships_app_insert ON tema.memberships FOR INSERT TO tema_app
  WITH CHECK (company_id = ANY ((SELECT tema.actor_company_ids())::uuid[]) AND (SELECT tema.actor_has_role('protocol_office'))
              AND granted_by = (SELECT tema.actor_id()));
CREATE POLICY memberships_app_update ON tema.memberships FOR UPDATE TO tema_app
  USING (company_id = ANY ((SELECT tema.actor_company_ids())::uuid[]) AND (SELECT tema.actor_has_role('protocol_office')))
  WITH CHECK (true);
CREATE POLICY memberships_auditor ON tema.memberships FOR SELECT TO tema_auditor USING (true);

ALTER TABLE tema.consents ENABLE ROW LEVEL SECURITY;
CREATE POLICY consents_app_read ON tema.consents FOR SELECT TO tema_app
  USING (user_id = (SELECT tema.actor_id()) OR tema.user_visible(user_id));
CREATE POLICY consents_app_insert ON tema.consents FOR INSERT TO tema_app
  WITH CHECK (user_id = (SELECT tema.actor_id()));
CREATE POLICY consents_app_update ON tema.consents FOR UPDATE TO tema_app
  USING (user_id = (SELECT tema.actor_id())) WITH CHECK (user_id = (SELECT tema.actor_id()));

-- Authentication tables: tema_auth only.
ALTER TABLE tema.auth_sessions ENABLE ROW LEVEL SECURITY;
CREATE POLICY auth_sessions_auth ON tema.auth_sessions FOR ALL TO tema_auth USING (true) WITH CHECK (true);
ALTER TABLE tema.auth_accounts ENABLE ROW LEVEL SECURITY;
CREATE POLICY auth_accounts_auth ON tema.auth_accounts FOR ALL TO tema_auth USING (true) WITH CHECK (true);
ALTER TABLE tema.auth_verifications ENABLE ROW LEVEL SECURITY;
CREATE POLICY auth_verifications_auth ON tema.auth_verifications FOR ALL TO tema_auth USING (true) WITH CHECK (true);
ALTER TABLE tema.auth_two_factors ENABLE ROW LEVEL SECURITY;
CREATE POLICY auth_two_factors_auth ON tema.auth_two_factors FOR ALL TO tema_auth USING (true) WITH CHECK (true);
ALTER TABLE tema.auth_passkeys ENABLE ROW LEVEL SECURITY;
CREATE POLICY auth_passkeys_auth ON tema.auth_passkeys FOR ALL TO tema_auth USING (true) WITH CHECK (true);

-- Access codes: visible to staff of the company; issued by curators and the protocol office.
ALTER TABLE tema.access_codes ENABLE ROW LEVEL SECURITY;
CREATE POLICY access_codes_app_read ON tema.access_codes FOR SELECT TO tema_app
  USING (company_id = ANY ((SELECT tema.actor_company_ids())::uuid[])
         AND ((SELECT tema.actor_has_role('protocol_office')) OR issued_by = (SELECT tema.actor_id())
              OR (SELECT tema.actor_has_role('auditor'))));
CREATE POLICY access_codes_app_insert ON tema.access_codes FOR INSERT TO tema_app
  WITH CHECK (company_id = ANY ((SELECT tema.actor_company_ids())::uuid[]) AND issued_by = (SELECT tema.actor_id())
              AND ((SELECT tema.actor_has_role('protocol_office')) OR (SELECT tema.actor_has_role('curator'))));
CREATE POLICY access_codes_app_update ON tema.access_codes FOR UPDATE TO tema_app
  USING (company_id = ANY ((SELECT tema.actor_company_ids())::uuid[])
         AND ((SELECT tema.actor_has_role('protocol_office')) OR issued_by = (SELECT tema.actor_id())))
  WITH CHECK (true);
CREATE POLICY access_codes_auditor ON tema.access_codes FOR SELECT TO tema_auditor USING (true);

ALTER TABLE tema.access_code_redemptions ENABLE ROW LEVEL SECURITY;
CREATE POLICY access_code_redemptions_app_read ON tema.access_code_redemptions FOR SELECT TO tema_app
  USING (user_id = (SELECT tema.actor_id()) OR company_id = ANY ((SELECT tema.actor_company_ids())::uuid[]));
CREATE POLICY access_code_redemptions_auditor ON tema.access_code_redemptions FOR SELECT TO tema_auditor USING (true);

-- Audit log: readable by auditors and the protocol office within their companies; never writable
-- directly (writes go through audit.append, which runs as the owner).
ALTER TABLE audit.entries ENABLE ROW LEVEL SECURITY;
CREATE POLICY entries_app_read ON audit.entries FOR SELECT TO tema_app
  USING (company_id = ANY ((SELECT tema.actor_company_ids())::uuid[])
         AND ((SELECT tema.actor_has_role('auditor')) OR (SELECT tema.actor_has_role('protocol_office'))
              OR (SELECT tema.actor_has_role('top_executive'))));
CREATE POLICY entries_auditor ON audit.entries FOR SELECT TO tema_auditor USING (true);

ALTER TABLE audit.chain_heads ENABLE ROW LEVEL SECURITY;
CREATE POLICY chain_heads_auditor ON audit.chain_heads FOR SELECT TO tema_auditor USING (true);

ALTER TABLE audit.read_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY read_events_app_insert ON audit.read_events FOR INSERT TO tema_app
  WITH CHECK (actor_id = (SELECT tema.actor_id()) AND company_id = ANY ((SELECT tema.actor_company_ids())::uuid[]));
CREATE POLICY read_events_app_read ON audit.read_events FOR SELECT TO tema_app
  USING (company_id = ANY ((SELECT tema.actor_company_ids())::uuid[]) AND (SELECT tema.actor_has_role('auditor')));
CREATE POLICY read_events_auditor ON audit.read_events FOR SELECT TO tema_auditor USING (true);

ALTER TABLE audit.read_batches ENABLE ROW LEVEL SECURITY;
CREATE POLICY read_batches_app_read ON audit.read_batches FOR SELECT TO tema_app
  USING (company_id = ANY ((SELECT tema.actor_company_ids())::uuid[]));
CREATE POLICY read_batches_auditor ON audit.read_batches FOR SELECT TO tema_auditor USING (true);

ALTER TABLE audit.anchors ENABLE ROW LEVEL SECURITY;
CREATE POLICY anchors_app_read ON audit.anchors FOR SELECT TO tema_app USING ((SELECT tema.actor_id()) IS NOT NULL);
CREATE POLICY anchors_auditor ON audit.anchors FOR SELECT TO tema_auditor USING (true);

-- migrate:down
-- Forward-only: restore from backup.
