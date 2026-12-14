import { createHash } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import pg from 'pg';
import { verifyAll } from '@/cli/audit-verifier';
import {
  ACCESS_LIMITS,
  type Actor,
  type AuthRuntime,
  answerDsr,
  createAuthPool,
  createAuthRuntime,
  createAuthService,
  createDsr,
  grantMembership,
  hashAccessCode,
  issueAccessCode,
  loadActor,
  normalizeAccessCode,
} from '@/modules/access';
import { appendAudit, canonicalize, type JsonValue } from '@/modules/audit';
import {
  approveSettings,
  DRAFT_SETTINGS_V1,
  dictionaries,
  proposalFrom,
  proposeCalendar,
  proposeSettings,
} from '@/modules/config';
import {
  answerQuestion,
  confirmSubmission,
  createSubmission,
  getOwnSubmission,
  markReadyForConfirmation,
  prefill,
  submitTypedText,
} from '@/modules/intake';
import {
  type AssessmentSeen,
  assessManual,
  type DecisionDeclaration,
  decideTopic,
  declareConflict,
  escalateTopic,
  getConflictParties,
} from '@/modules/pipeline';
import { confirmRouting, type ProposeRoutingResult, proposeRouting } from '@/modules/routing';
import { createDb, type Db, sql, type Tx } from '@/platform/db';
import { FICTIONAL_DATA_DEPLOYMENTS, holdsFictionalDataOnly, resolveDeployment } from '@/platform/deployment';
import { InMemoryJobQueue, type JobPayload } from '@/platform/jobs';
import type { RoleCode } from '@/platform/schema';
import {
  DEMO_ACCESS_CODES,
  DEMO_ACCOUNTS,
  DEMO_EARLIER_CONSENT_VERSION,
  type DemoAccountKey,
  type DemoAccountSpec,
  demoAccount,
  resolveDemoPassword,
} from './accounts';
import {
  DEMO_CALENDAR,
  DEMO_COMPANIES,
  DEMO_DRAFT_LABEL,
  DEMO_HOLDING_CODE,
  DEMO_REJECTION_REASONS,
  DEMO_SLAS,
  DEMO_STAGES,
} from './holding';
import { DEMO_FUNNEL_TOPICS, DEMO_TOPICS, type DemoFunnelTopicSpec, type DemoTopicSpec } from './topics';
import { hotp, storedTotp, totpFromStored, totpParams } from './totp';

// The demo seed (`pnpm db:seed`, ROADMAP Stage 0): a fictional holding with companies, business
// lines, departments, pipeline stages, draft deadlines and rejection reasons, draft settings v1, demo
// staff with a second factor, one author who joined by access code and one open access code.
//
// How it writes. Only the first steps run as the system, because nobody exists yet who could act:
//   1. as the owner role, one transaction: the root company and settings version 1 (system.seeded);
//   2. the protocol-office account (authentication library), made an employee (user.created) and
//      given its protocol-office membership as the system (system.seeded), then its second factor.
// Everything after that goes through the module services as a person: the protocol office creates
// the dictionaries and grants every membership; curator A issues the access codes; the author joins
// through the access module's redemption. Each of those writes its own audit entries.
//
// Slice 1.2 adds two arrangements for the consent and rights screens: the author files two rights
// requests (a copy of the data, answered by the protocol office; an objection, left open), and an
// earlier author joins at the consent wording in force before v3. No service writes an older wording,
// so that one join runs tema.consume_access_code as the owner with the version guard off for that
// transaction only, and says so in a system.seeded entry.
//
// Slice 1.3 adds settings version 2 and the author's topics. The protocol office proposes version 2 (the
// built-in v2 defaults carried over from v1: every AI switch off, content locales kk, ru and en) and the
// top executive approves it, both through the configuration module. The author then submits the
// fictional proposals of ./topics.ts (Kazakh, Russian, English) through the intake module: typed text, the
// rule-chosen questions answered, confirmation, which registers the topic (pipeline, topic.registered).
// Registration hands its scoring job to a queue in memory instead of the outbox. For the topics meant to
// be `scored` the seed then runs that job's step itself, as the worker does, on the worker role:
// assessManual with reason settings_off (topic.assessed by the system, "Not AI-assessed"). For the one
// topic meant to stay `new` the job is held back, so the screens show a topic at stage New; in a real
// deployment every registration queues its job and the worker scores it within seconds.
//
// Slice 1.4 adds the human funnel. The scoring step now also proposes where each scored topic goes
// (routing.proposed as the system, as the worker does), so the routing form of the protocol office shows a
// proposal with its explanation. Business lines carry routing keywords, and two rejection reasons exist
// that the decision form must not offer (one hidden from authors, one retired). The author then submits
// the fictional proposals of DEMO_FUNNEL_TOPICS; the protocol office routes each to curator A on the
// residential line (writing the English title and summary for a card in another language), and curator A
// opens the conflict step (topic.parties_viewed), declares, and takes, returns, rejects or escalates the
// topic, or declares a conflict, through the pipeline module, each with its audit entries.
//
// Refused outside development, test and demo and outside demo mode (seedRefusal). Idempotent: a database that already
// carries the seed's completion marker is left alone. Finishes by verifying every audit chain with the
// independent verifier; a chain that does not verify fails the seed.

/** Seed format version, recorded in the completion marker. */
export const SEED_VERSION = 5;

export interface SeedDatabaseUrls {
  owner: string;
  app: string;
  auth: string;
  auditor: string;
  /** The worker's pipeline role (tema_worker): the seed runs the scoring step of slice 1.3 with it. */
  worker: string;
}

export interface SeedOptions {
  urls: SeedDatabaseUrls;
  /** AUTH_SECRET of the application: second factors are encrypted with it. */
  secret: string;
  /** APP_BASE_URL of the application. */
  baseURL: string;
  /** Checked by seedRefusal and read for TEMA_DEMO_PASSWORD. Default: process.env. */
  environment?: Record<string, string | undefined>;
  /** AUDIT_WITNESS_DIR: only read, to warn about witness files left from an earlier database. */
  witnessDir?: string | null;
  /** Progress lines (English, for the console). */
  log?: (line: string) => void;
}

export interface SeedCounts {
  companies: number;
  businessLines: number;
  departments: number;
  stages: number;
  slas: number;
  rejectionReasons: number;
  settingsVersions: number;
  calendarVersions: number;
  users: number;
  staff: number;
  authors: number;
  memberships: number;
  accessCodes: number;
  openAccessCodes: number;
  topics: number;
}

export interface SeedVerification {
  ok: boolean;
  chains: number;
  entries: number;
  anchors: number;
  problemCount: number;
  /** First problems, as "code: message". */
  problems: string[];
}

export interface SeedSummary {
  outcome: 'seeded' | 'already_seeded';
  counts: SeedCounts;
  accounts: { email: string; role: RoleCode; companyCode: string; staff: boolean }[];
  /** The plain open access code: only on the run that issued it (only its hash is stored). */
  openAccessCode: string | null;
  openAccessCodeHint: string | null;
  openAccessCodeExpiresAt: Date | null;
  passwordSource: 'default' | 'TEMA_DEMO_PASSWORD';
  /**
   * Public topic ID by the key of its spec in DEMO_TOPICS and DEMO_FUNNEL_TOPICS. Only on the run that
   * seeded; empty when the database was already seeded.
   */
  topics: Record<string, string>;
  verification: SeedVerification;
  warnings: string[];
}

/** The seed must not run here (production, or demo mode off). */
export class SeedRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SeedRefusedError';
  }
}

/** The database is in a state the seed cannot continue from (partly seeded, or another seed running). */
export class SeedStateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SeedStateError';
  }
}

/**
 * Why the seed must not run in this environment, or null if it may. The seed creates accounts with a
 * published password, so it runs only where the deployment is development, test or demo (the allow-list
 * of src/platform/deployment.ts; security check SEC-F02): staging, production, an unknown name and an
 * unset TEMA_DEPLOYMENT are all refused.
 */
export function seedRefusal(source: Record<string, string | undefined> = process.env): string | null {
  if (source.NODE_ENV === 'production') {
    return 'NODE_ENV is production: the demo seed never runs in production';
  }
  const resolved = resolveDeployment(source);
  if (resolved.problem !== undefined) return `${resolved.problem}: the demo seed did not run`;
  if (!holdsFictionalDataOnly(resolved.deployment)) {
    return `TEMA_DEPLOYMENT is ${resolved.deployment}: the demo seed runs only in ${FICTIONAL_DATA_DEPLOYMENTS.join(', ')}`;
  }
  if (source.TEMA_DEMO !== '1') {
    return 'TEMA_DEMO is not 1: the seed creates demo accounts with a published password, so it runs in demo mode only';
  }
  return null;
}

// --------------------------------------------------------------------------------------------------
// Entry point
// --------------------------------------------------------------------------------------------------

interface SeedContext {
  owner: Db;
  app: Db;
  worker: Db;
  runtime: AuthRuntime;
  password: string;
  log: (line: string) => void;
}

const SEED_LOCK = 'tema.demo_seed';

export async function seedDemo(opts: SeedOptions): Promise<SeedSummary> {
  const environment = opts.environment ?? process.env;
  const refusal = seedRefusal(environment);
  if (refusal) throw new SeedRefusedError(refusal);
  let password: string;
  try {
    password = resolveDemoPassword(environment);
  } catch (error) {
    throw new SeedRefusedError((error as Error).message);
  }
  const passwordSource = environment.TEMA_DEMO_PASSWORD ? 'TEMA_DEMO_PASSWORD' : 'default';
  const log = opts.log ?? (() => undefined);

  const lock = new pg.Client({ connectionString: opts.urls.owner });
  const owner = createDb(opts.urls.owner, { max: 2 });
  const app = createDb(opts.urls.app, { max: 4 });
  const worker = createDb(opts.urls.worker, { max: 2 });
  const runtime = createAuthRuntime({
    pool: createAuthPool(opts.urls.auth),
    secret: opts.secret,
    baseURL: opts.baseURL,
    // The seed signs each account in a few times in a row; the library's limiter would refuse that.
    rateLimit: false,
  });
  const ctx: SeedContext = { owner, app, worker, runtime, password, log };
  try {
    await lock.connect();
    const locked = await lock.query<{ ok: boolean }>('select pg_try_advisory_lock(hashtext($1)) as ok', [
      SEED_LOCK,
    ]);
    if (locked.rows[0]?.ok !== true)
      throw new SeedStateError('another seed is running against this database');

    const state = await seedState(owner);
    let open: { code: string; hint: string; expiresAt: Date; topics: Record<string, string> } | null = null;
    if (state === 'partial') {
      throw new SeedStateError(
        'the database holds data but no completed demo seed (an earlier seed failed, or this is not a demo database); run `pnpm db:reset` for a fresh demo database',
      );
    }
    if (state === 'fresh') {
      open = await seedFresh(ctx);
    } else {
      log('already seeded: the demo holding and its completion marker exist; nothing written');
    }

    const verification = await verifyChains(opts.urls.auditor);
    const counts = await countRows(owner);
    const hint = open ? { hint: open.hint, expiresAt: open.expiresAt } : await openCodeHint(owner);
    const warnings = await witnessWarnings(opts.witnessDir ?? null, verification.anchors);
    return {
      outcome: state === 'fresh' ? 'seeded' : 'already_seeded',
      counts,
      accounts: DEMO_ACCOUNTS.map((a) => ({
        email: a.email,
        role: a.role,
        companyCode: a.companyCode,
        staff: a.staff,
      })),
      openAccessCode: open?.code ?? null,
      openAccessCodeHint: hint?.hint ?? null,
      openAccessCodeExpiresAt: hint?.expiresAt ?? null,
      passwordSource,
      topics: open?.topics ?? {},
      verification,
      warnings,
    };
  } finally {
    await lock.end().catch(() => undefined);
    await Promise.allSettled([owner.destroy(), app.destroy(), worker.destroy(), runtime.authDb.destroy()]);
  }
}

/** fresh: nothing there; seeded: the completion marker exists; partial: anything else. */
async function seedState(owner: Db): Promise<'fresh' | 'seeded' | 'partial'> {
  const r = await sql<{
    companies: number;
    users: number;
    stages: number;
    settings: number;
    marker: boolean;
  }>`
    select (select count(*) from tema.companies)::int as companies,
           (select count(*) from tema.users)::int as users,
           (select count(*) from tema.stages)::int as stages,
           (select count(*) from tema.config_versions)::int as settings,
           exists (select 1 from audit.entries e
                    where e.company_id = tema.holding_id() and e.action = 'system.seeded'
                      and e.subject_type = 'seed' and e.subject_id = ${DEMO_HOLDING_CODE}) as marker`.execute(
    owner,
  );
  const row = r.rows[0];
  if (!row) throw new Error('seed state query returned no row');
  if (row.marker) return 'seeded';
  if (row.companies === 0 && row.users === 0 && row.stages === 0 && row.settings === 0) return 'fresh';
  return 'partial';
}

async function seedFresh(
  ctx: SeedContext,
): Promise<{ code: string; hint: string; expiresAt: Date; topics: Record<string, string> }> {
  const holdingId = await bootstrapHolding(ctx);
  ctx.log('holding and settings version 1 (draft) created');

  const po = demoAccount('protocol_office');
  const poId = await createEmployeeAccount(ctx, po, holdingId);
  await bootstrapProtocolOffice(ctx, poId, holdingId);
  await enableSecondFactor(ctx, po.email, poId);
  let poActor = await actorFor(ctx, poId, 'protocol_office');
  ctx.log(`protocol office ${po.email} bootstrapped with a second factor`);

  // Dictionaries, as the protocol office through the configuration module.
  const companies = new Map<string, string>([[DEMO_HOLDING_CODE, holdingId]]);
  for (const company of DEMO_COMPANIES) {
    if (company.parentCode === null) continue;
    const parentId = companies.get(company.parentCode);
    if (!parentId) throw new Error(`parent ${company.parentCode} of ${company.code} is not seeded yet`);
    const entry = await dictionaries.create(ctx.app, poActor, 'company', {
      parentId,
      code: company.code,
      name: company.name,
    });
    companies.set(company.code, entry.id);
    // A new company joins the protocol office's scope; the actor is a snapshot, so load it again.
    poActor = await actorFor(ctx, poId, 'protocol_office');
  }
  const units = new Map<string, { id: string; revision: number }>();
  for (const company of DEMO_COMPANIES) {
    const companyId = need(companies, company.code);
    for (const line of company.businessLines) {
      const entry = await dictionaries.create(ctx.app, poActor, 'business_line', {
        companyId,
        code: line.code,
        name: line.name,
        keywords: Object.fromEntries(Object.entries(line.keywords ?? {}).map(([k, v]) => [k, [...v]])),
      });
      units.set(`${company.code}/line/${line.code}`, { id: entry.id, revision: entry.revision });
    }
    for (const department of company.departments) {
      const entry = await dictionaries.create(ctx.app, poActor, 'department', {
        companyId,
        code: department.code,
        name: department.name,
      });
      units.set(`${company.code}/department/${department.code}`, { id: entry.id, revision: entry.revision });
    }
  }
  const stages = new Map<string, string>();
  for (const stage of DEMO_STAGES) {
    const entry = await dictionaries.create(ctx.app, poActor, 'stage', {
      code: stage.code,
      name: stage.name,
      sortOrder: stage.sortOrder,
      isTerminal: stage.isTerminal,
    });
    stages.set(stage.code, entry.id);
  }
  for (const sla of DEMO_SLAS) {
    await dictionaries.create(ctx.app, poActor, 'sla', {
      stageId: need(stages, sla.stageCode),
      companyId: null,
      durationValue: sla.durationValue,
      durationUnit: sla.durationUnit,
      escalateToRole: sla.escalateToRole,
    });
  }
  const reasons = new Map<string, string>();
  for (const reason of DEMO_REJECTION_REASONS) {
    const entry = await dictionaries.create(ctx.app, poActor, 'rejection_reason', {
      companyId: null,
      code: reason.code,
      name: reason.name,
      visibleToAuthor: reason.visibleToAuthor ?? true,
      sortOrder: reason.sortOrder,
    });
    if (reason.active === false) {
      await dictionaries.deactivate(ctx.app, poActor, 'rejection_reason', entry.id, entry.revision);
    }
    reasons.set(reason.code, entry.id);
  }
  ctx.log(
    `dictionaries created by the protocol office: ${companies.size - 1} companies under the holding, ${units.size} business lines and departments, ` +
      `${stages.size} stages, ${DEMO_SLAS.length} stage deadlines and ${DEMO_REJECTION_REASONS.length} rejection reasons (${DEMO_DRAFT_LABEL})`,
  );
  // The work calendar, proposed by the protocol office and left for a second person to approve.
  await proposeCalendar(
    ctx.app,
    poActor,
    DEMO_CALENDAR,
    `Fictional demo calendar, not the official one (${DEMO_DRAFT_LABEL})`,
  );
  ctx.log(`work calendar version 1 proposed by the protocol office (fictional, ${DEMO_DRAFT_LABEL})`);

  // Staff, each made an employee by the system and given its role by the protocol office.
  const people = new Map<DemoAccountKey, string>([['protocol_office', poId]]);
  for (const spec of DEMO_ACCOUNTS) {
    if (!spec.staff || spec.key === 'protocol_office') continue;
    const userId = await createEmployeeAccount(ctx, spec, holdingId);
    await grantMembership(ctx.app, poActor, {
      userId,
      role: spec.role,
      companyId: need(companies, spec.companyCode),
      businessLineId: spec.businessLineCode
        ? need(units, `${spec.companyCode}/line/${spec.businessLineCode}`).id
        : null,
      departmentId: spec.departmentCode
        ? need(units, `${spec.companyCode}/department/${spec.departmentCode}`).id
        : null,
      maxConfidentiality: spec.level,
    });
    await enableSecondFactor(ctx, spec.email, userId);
    people.set(spec.key, userId);
    ctx.log(`staff ${spec.email} (${spec.role}) created with a second factor`);
  }

  // Settings version 2 (slice 1.3): proposed by the protocol office, approved by the top executive.
  const settingsV2 = await proposeSettings(
    ctx.app,
    poActor,
    proposalFrom(DRAFT_SETTINGS_V1),
    `Fictional demo settings version 2, every AI switch off (${DEMO_DRAFT_LABEL})`,
  );
  const topExecutive = await actorFor(ctx, need(people, 'top_executive'), 'top_executive');
  await approveSettings(ctx.app, topExecutive, settingsV2.id);
  ctx.log(
    `settings version ${settingsV2.version} proposed by the protocol office and approved by the top executive (AI off, ${DEMO_DRAFT_LABEL})`,
  );

  // Default curators and a department head: a change of revision 1 to 2, logged by the module.
  for (const [key, unitKey, field] of [
    ['curator_a', 'demo-construction/line/residential', 'defaultCuratorId'],
    ['curator_b', 'demo-mining-metals/line/copper', 'defaultCuratorId'],
    ['department_member', 'demo-construction/department/investment', 'headUserId'],
  ] as const) {
    const unit = need(units, unitKey);
    const userId = need(people, key);
    if (field === 'headUserId') {
      await dictionaries.update(
        ctx.app,
        poActor,
        'department',
        unit.id,
        { headUserId: userId },
        unit.revision,
      );
    } else {
      await dictionaries.update(
        ctx.app,
        poActor,
        'business_line',
        unit.id,
        { defaultCuratorId: userId },
        unit.revision,
      );
    }
  }

  // Access codes, issued by curator A; the author joins with the first one.
  const curatorA = await actorFor(ctx, need(people, 'curator_a'), 'curator');
  const forAuthor = await issueAccessCode(ctx.app, curatorA, {
    companyId: need(companies, DEMO_ACCESS_CODES.redeemed.companyCode),
    label: DEMO_ACCESS_CODES.redeemed.label,
    locale: DEMO_ACCESS_CODES.redeemed.locale,
  });
  const open = await issueAccessCode(ctx.app, curatorA, {
    companyId: need(companies, DEMO_ACCESS_CODES.open.companyCode),
    label: DEMO_ACCESS_CODES.open.label,
    locale: DEMO_ACCESS_CODES.open.locale,
  });
  const author = demoAccount('author');
  const joined = await createAuthService(ctx.runtime, ctx.app).redeemAccessCode({
    code: forAuthor.code,
    displayName: author.displayName,
    email: author.email,
    password: ctx.password,
    consents: { personalData: true, aiProcessing: true },
    locale: DEMO_ACCESS_CODES.redeemed.locale,
    clientAddress: null,
  });
  await ctx.runtime.auth.api.signOut({ headers: cookieHeaders(joined.headers) });
  people.set('author', joined.userId);
  ctx.log(`author ${author.email} joined with an access code from curator A`);

  // The author's rights requests (slice 1.2), filed and answered through the access module.
  const authorActor = await loadActor(ctx.app, joined.userId);
  if (!authorActor) throw new Error('the demo author cannot act');
  const copyRequest = await createDsr(ctx.app, authorActor, { kind: 'access' });
  await answerDsr(ctx.app, poActor, copyRequest.id);
  await createDsr(ctx.app, authorActor, { kind: 'objection' });
  ctx.log('author requests: a copy of the data (answered by the protocol office), an objection (open)');

  // The author's topics (slice 1.3), submitted through the intake module.
  const authorCompany = need(companies, DEMO_ACCESS_CODES.redeemed.companyCode);
  const topics: Record<string, string> = {};
  const registered: string[] = [];
  for (const spec of DEMO_TOPICS) {
    const topic = await seedTopic(ctx, authorActor, authorCompany, spec);
    topics[spec.key] = topic.publicId;
    registered.push(`${topic.publicId} (${spec.language}, ${spec.stage})`);
  }
  ctx.log(`author topics: ${registered.join(', ')} (fictional; scored means Not AI-assessed)`);

  // The human funnel (slice 1.4): routed by the protocol office to curator A, who acts on each.
  const funnel: FunnelPeople = {
    protocolOffice: poActor,
    curator: curatorA,
    companyId: need(companies, 'demo-construction'),
    businessLineId: need(units, 'demo-construction/line/residential').id,
    reasons,
  };
  const outcomes: string[] = [];
  for (const spec of DEMO_FUNNEL_TOPICS) {
    const topic = await seedTopic(ctx, authorActor, authorCompany, spec);
    await seedFunnelOutcome(ctx, funnel, topic, spec);
    topics[spec.key] = topic.publicId;
    outcomes.push(`${topic.publicId} ${spec.outcome}`);
  }
  ctx.log(`funnel topics, routed to curator A: ${outcomes.join(', ')}`);

  // An author whose consents name the earlier wording, for the re-acceptance screen.
  const earlier = demoAccount('earlier_author');
  const forEarlier = await issueAccessCode(ctx.app, curatorA, {
    companyId: need(companies, DEMO_ACCESS_CODES.earlier.companyCode),
    label: DEMO_ACCESS_CODES.earlier.label,
    locale: DEMO_ACCESS_CODES.earlier.locale,
  });
  people.set('earlier_author', await joinAtEarlierWording(ctx, earlier, forEarlier.code, holdingId));
  ctx.log(`author ${earlier.email} joined at the earlier consent wording ${DEMO_EARLIER_CONSENT_VERSION}`);

  // Completion marker: a later run finds it and leaves the database alone.
  await ctx.owner.transaction().execute(async (tx) => {
    await appendAudit(tx, {
      companyId: holdingId,
      action: 'system.seeded',
      actor: { id: null, role: 'system' },
      subject: { type: 'seed', id: DEMO_HOLDING_CODE },
      after: {
        step: 'completed',
        seed_version: SEED_VERSION,
        company_count: companies.size,
        user_count: people.size,
      },
    });
  });
  return { code: open.code, hint: open.hint, expiresAt: open.expiresAt, topics };
}

// --------------------------------------------------------------------------------------------------
// Bootstrap (as the system): nobody exists yet who could act through a service
// --------------------------------------------------------------------------------------------------

/** Root company (revision 1 with its dictionary revision) and settings version 1, one transaction. */
async function bootstrapHolding(ctx: SeedContext): Promise<string> {
  const holding = DEMO_COMPANIES.find((c) => c.parentCode === null);
  if (!holding) throw new Error('DEMO_COMPANIES has no root');
  return ctx.owner.transaction().execute(async (tx) => {
    const root = await tx
      .insertInto('tema.companies')
      .values({ code: holding.code, name_i18n: JSON.stringify(holding.name), parent_id: null })
      .returning(['id', 'revision', 'active'])
      .executeTakeFirstOrThrow();
    await sql`insert into tema.dictionary_revisions (kind, entity_id, company_id, revision, data, changed_by)
              select 'company', t.id, t.id, t.revision, to_jsonb(t), null
                from tema.companies t where t.id = ${root.id}`.execute(tx);
    await seeded(
      tx,
      root.id,
      { type: 'company', id: root.id },
      {
        step: 'holding',
        key: holding.code,
        parent_id: null,
        active: root.active,
        revision: root.revision,
      },
    );

    const content = DRAFT_SETTINGS_V1 as unknown as JsonValue;
    const version = await tx
      .insertInto('tema.config_versions')
      .values({
        kind: 'settings',
        company_id: null,
        version: 1,
        content: JSON.stringify(content),
        note: `Built-in settings v1 from the demo seed (${DEMO_DRAFT_LABEL})`,
        created_by: null,
      })
      .returning(['id', 'version'])
      .executeTakeFirstOrThrow();
    await seeded(
      tx,
      root.id,
      { type: 'config_version', id: version.id },
      {
        step: 'settings',
        kind: 'settings',
        version: version.version,
        company_id: null,
        content_sha256: createHash('sha256').update(canonicalize(content), 'utf8').digest('hex'),
        approved: false,
      },
    );
    return root.id;
  });
}

/** The first protocol-office membership, granted by the system (no protocol office exists yet). */
async function bootstrapProtocolOffice(ctx: SeedContext, userId: string, holdingId: string): Promise<void> {
  const spec = demoAccount('protocol_office');
  await ctx.owner.transaction().execute(async (tx) => {
    const row = await tx
      .insertInto('tema.memberships')
      .values({
        user_id: userId,
        role_code: 'protocol_office',
        company_id: holdingId,
        business_line_id: null,
        department_id: null,
        max_confidentiality: spec.level,
        valid_to: null,
        granted_by: null,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await seeded(
      tx,
      holdingId,
      { type: 'membership', id: row.id },
      {
        step: 'protocol_office',
        user_id: userId,
        role: 'protocol_office',
        company_id: holdingId,
        business_line_id: null,
        department_id: null,
        max_confidentiality: spec.level,
        granted_by: null,
      },
    );
  });
}

function seeded(tx: Tx, companyId: string, subject: { type: string; id: string }, after: JsonValue) {
  return appendAudit(tx, {
    companyId,
    action: 'system.seeded',
    actor: { id: null, role: 'system' },
    subject,
    after,
  });
}

// --------------------------------------------------------------------------------------------------
// Accounts
// --------------------------------------------------------------------------------------------------

/**
 * A staff account: created by the authentication library (as on any sign-up), then made an employee
 * by the system with `user.created` in the same transaction. The library creates the row as its own
 * role in a transaction of its own, so the two steps cannot share one (as in redemption).
 */
async function createEmployeeAccount(
  ctx: SeedContext,
  spec: DemoAccountSpec,
  holdingId: string,
): Promise<string> {
  const created = await ctx.runtime.auth.api.signUpEmail({
    body: { name: spec.displayName, email: spec.email, password: ctx.password },
  });
  const userId = created.user.id;
  // With autoSignIn off the library answers a taken e-mail with a made-up user (anti-enumeration).
  const own = await sql<{ id: string }>`
    select id from tema.users where id = ${userId}::uuid and email = ${spec.email}`.execute(
    ctx.runtime.authDb,
  );
  if (own.rows.length !== 1) throw new SeedStateError(`demo account ${spec.email} already exists`);

  await ctx.owner.transaction().execute(async (tx) => {
    await tx.updateTable('tema.users').set({ kind: 'employee' }).where('id', '=', userId).execute();
    await appendAudit(tx, {
      companyId: holdingId,
      action: 'user.created',
      actor: { id: null, role: 'system' },
      subject: { type: 'user', id: userId },
      after: { kind: 'employee', sponsor_id: null, locale: 'en' },
    });
  });
  return userId;
}

/**
 * The earlier author: an account created by the library as on any sign-up, then joined with an access
 * code exactly as the redemption does (tema.consume_access_code: use count, membership, consents,
 * sponsor and their audit entries), except that the consents name the earlier wording. The version
 * guard refuses that wording, so the owner turns it off for this one transaction and records why.
 */
async function joinAtEarlierWording(
  ctx: SeedContext,
  spec: DemoAccountSpec,
  code: string,
  holdingId: string,
): Promise<string> {
  const symbols = normalizeAccessCode(code);
  if (!symbols) throw new Error('the access code for the earlier author is malformed');
  const created = await ctx.runtime.auth.api.signUpEmail({
    body: { name: spec.displayName, email: spec.email, password: ctx.password },
  });
  const userId = created.user.id;
  const own = await sql<{ id: string }>`
    select id from tema.users where id = ${userId}::uuid and email = ${spec.email} and sponsor_id is null`.execute(
    ctx.runtime.authDb,
  );
  if (own.rows.length !== 1) throw new SeedStateError(`demo account ${spec.email} already exists`);

  await ctx.owner.transaction().execute(async (tx) => {
    await sql`alter table tema.consents disable trigger consents_guard`.execute(tx);
    const joined = await sql<{ membership_id: string }>`
      select membership_id
        from tema.consume_access_code(
          ${hashAccessCode(symbols)}, ${userId}::uuid,
          ${JSON.stringify({ personal_data: true, ai_processing: true })}::jsonb,
          ${DEMO_EARLIER_CONSENT_VERSION}, ${DEMO_ACCESS_CODES.earlier.locale}, 'web',
          ${ACCESS_LIMITS.newAccountMaxAgeSeconds}::integer, null)`.execute(tx);
    await sql`alter table tema.consents enable trigger consents_guard`.execute(tx);
    if (joined.rows.length !== 1) throw new Error('consume_access_code returned no row');
    await seeded(
      tx,
      holdingId,
      { type: 'user', id: userId },
      {
        step: 'earlier_consent_wording',
        text_version: DEMO_EARLIER_CONSENT_VERSION,
        note: 'consents recorded at the wording in force before v3; the version guard was off for this transaction only',
      },
    );
  });
  return userId;
}

// --------------------------------------------------------------------------------------------------
// Topics (slice 1.3)
// --------------------------------------------------------------------------------------------------

interface SeededTopic {
  topicId: string;
  publicId: string;
  /** The topic's revision after the seed's last step on it. */
  revision: number;
  /** The routing proposal of the scoring step; null when the topic was held at stage New. */
  proposal: ProposeRoutingResult | null;
}

/**
 * Submits one fictional proposal as the author, through the intake module: the submission (C1), the
 * typed text (rule draft, language proposal, rule-chosen questions), an answer to each question the spec
 * answers, the rest skipped, and the confirmation that registers the topic. The scoring job goes to a
 * queue in memory; for a `scored` topic the seed then runs the job's step on the worker role, as
 * src/worker/jobs/scoring-score.ts does (assessManual, then the routing proposal, one transaction), and
 * for a `new` topic it is held back (see the file comment).
 */
async function seedTopic(
  ctx: SeedContext,
  author: Actor,
  companyId: string,
  spec: DemoTopicSpec,
): Promise<SeededTopic> {
  const { submissionId } = await createSubmission(ctx.app, author, {
    companyId,
    inputLocale: spec.inputLocale,
  });
  const drafted = await submitTypedText(ctx.app, author, { submissionId, text: spec.text });
  if (drafted.language !== spec.language) {
    throw new Error(
      `demo topic ${spec.key}: language ${drafted.language ?? 'none'}, expected ${spec.language}`,
    );
  }
  let state = drafted.state;
  if (state === 'awaiting_clarification') {
    const asked = await getOwnSubmission(ctx.app, author, submissionId);
    for (const question of asked.questions) {
      const answer = spec.answers[question.field as keyof typeof spec.answers];
      if (answer === undefined || question.answered) continue;
      state = (
        await answerQuestion(ctx.app, author, {
          submissionId,
          questionId: question.questionId,
          text: answer,
        })
      ).state;
    }
    if (state === 'awaiting_clarification') await markReadyForConfirmation(ctx.app, author, { submissionId });
  }
  const card = (await getOwnSubmission(ctx.app, author, submissionId)).card;
  if (!card) throw new Error(`demo topic ${spec.key} has no card draft`);
  const jobs = new InMemoryJobQueue();
  const topic = await confirmSubmission(ctx.app, author, {
    submissionId,
    expectedRevision: card.revision,
    jobs,
  });
  const scoring = (await jobs.dispatchAll(ctx.worker)).filter((job) => job.queue === 'scoring.score');
  if (scoring.length !== 1) throw new Error(`demo topic ${spec.key}: ${scoring.length} scoring jobs`);
  const seeded: SeededTopic = {
    topicId: topic.topicId,
    publicId: topic.publicId,
    revision: 1,
    proposal: null,
  };
  if (spec.stage === 'scored') {
    const payload = scoring[0]?.payload as JobPayload<'scoring.score'>;
    const { assessed, proposal } = await ctx.worker.transaction().execute(async (tx) => ({
      assessed: await assessManual(tx, {
        topicId: payload.topic_id,
        expectedRevision: payload.revision,
        reason: 'settings_off',
      }),
      proposal: await proposeRouting(tx, { topicId: payload.topic_id, matcher: prefill.matchDictionary }),
    }));
    if (assessed.status !== 'assessed') {
      throw new Error(`demo topic ${spec.key} was not scored (${JSON.stringify(assessed)})`);
    }
    seeded.revision = assessed.revision;
    seeded.proposal = proposal;
  }
  return seeded;
}

// --------------------------------------------------------------------------------------------------
// The human funnel (slice 1.4)
// --------------------------------------------------------------------------------------------------

interface FunnelPeople {
  protocolOffice: Actor;
  curator: Actor;
  /** Where the protocol office routes every funnel topic: the construction group's residential line. */
  companyId: string;
  businessLineId: string;
  /** Rejection reason id by code. */
  reasons: ReadonlyMap<string, string>;
}

/** What the decision form shows of a topic the seed scored: "Not AI-assessed", no score, no flags. */
const NOT_AI_ASSESSED: AssessmentSeen = { mode: 'not_ai_assessed', scoreId: null, band: null, flags: [] };

/**
 * Routes the scored funnel topic to curator A as the protocol office (following the system's proposal
 * when it names the same company, line and curator; writing the English title and summary for a card in
 * another language), then acts as curator A: the conflict step (the parties are read and logged), the
 * declaration, and the decision the spec's `outcome` names.
 */
async function seedFunnelOutcome(
  ctx: SeedContext,
  people: FunnelPeople,
  topic: SeededTopic,
  spec: DemoFunnelTopicSpec,
): Promise<void> {
  const app = ctx.app;
  const curatorId = people.curator.userId;
  const p = topic.proposal;
  const follows =
    p?.status === 'proposed' &&
    p.companyId === people.companyId &&
    p.businessLineId === people.businessLineId &&
    p.curatorId === curatorId;
  const routed = await confirmRouting(app, people.protocolOffice, {
    topicId: topic.topicId,
    expectedRevision: topic.revision,
    companyId: people.companyId,
    businessLineId: people.businessLineId,
    curatorId,
    proposalId: follows && p?.status === 'proposed' ? p.proposalId : null,
    ...(spec.canonical ? { canonical: spec.canonical } : {}),
  });
  topic.revision = routed.revision;
  if (spec.outcome === 'routed') return;

  const curator = people.curator;
  await getConflictParties(app, curator, topic.topicId);
  const conflict = spec.outcome === 'conflict';
  const declared = await declareConflict(app, curator, {
    topicId: topic.topicId,
    expectedRevision: topic.revision,
    hasConflict: conflict,
    relation: conflict ? 'family' : 'none',
  });
  if (conflict) return;
  const declaration: DecisionDeclaration = { declarationId: declared.declarationId };
  const common = {
    topicId: topic.topicId,
    expectedRevision: topic.revision,
    declaration,
    assessmentSeen: NOT_AI_ASSESSED,
  };
  const result =
    spec.outcome === 'escalated'
      ? await escalateTopic(app, curator, { ...common, comment: spec.comment ?? null })
      : await decideTopic(app, curator, {
          ...common,
          kind: spec.outcome === 'taken' ? 'take' : spec.outcome === 'returned' ? 'rework' : 'reject',
          reasonId: spec.reasonCode ? need(people.reasons, spec.reasonCode) : null,
          comment: spec.comment ?? null,
        });
  topic.revision = result.revision;
}

/**
 * Turns on TOTP the way a person does on the second-factor screen: sign in, enable (password), confirm
 * with a code from the authenticator, sign out. The code is computed from the stored secret, as
 * currentTotp does, and cross-checked with the otpauth URI the library returned, so a seed whose demo
 * codes would be wrong fails here.
 */
async function enableSecondFactor(ctx: SeedContext, email: string, userId: string): Promise<void> {
  const { auth } = ctx.runtime;
  const signedIn = await auth.api.signInEmail({
    body: { email, password: ctx.password },
    returnHeaders: true,
  });
  let headers = cookieHeaders(signedIn.headers);
  const enabled = await auth.api.enableTwoFactor({ body: { password: ctx.password }, headers });
  if (!('totpURI' in enabled)) throw new Error('the authentication library did not offer TOTP');

  const stored = await storedTotp(ctx.runtime.authDb, userId);
  if (!stored) throw new Error(`no TOTP secret stored for ${email}`);
  const now = Date.now();
  const fromStore = await totpFromStored(ctx.runtime, stored.encryptedSecret, now);
  const { digits, period } = totpParams(auth);
  const uriSecret = new URL(enabled.totpURI).searchParams.get('secret') ?? '';
  const fromUri = hotp(base32Bytes(uriSecret), Math.floor(now / (period * 1000)), digits);
  if (fromStore.code !== fromUri)
    throw new Error('the stored TOTP secret does not decrypt to the enrolled one');

  const verified = await auth.api.verifyTOTP({
    body: { code: fromStore.code },
    headers,
    returnHeaders: true,
  });
  headers = cookieHeaders(verified.headers, headers);
  await auth.api.signOut({ headers });
}

async function actorFor(ctx: SeedContext, userId: string, role: RoleCode): Promise<Actor> {
  const actor = await loadActor(ctx.app, userId);
  if (!actor?.twoFactorEnabled || !actor.roles.some((r) => r.role === role)) {
    throw new Error(`demo ${role} account cannot act (no active ${role} role with a second factor)`);
  }
  return actor;
}

// --------------------------------------------------------------------------------------------------
// Helpers
// --------------------------------------------------------------------------------------------------

function need<K, V>(map: ReadonlyMap<K, V>, key: K): V {
  const value = map.get(key);
  if (value === undefined) throw new Error(`demo seed: ${String(key)} is not seeded`);
  return value;
}

/** The Cookie request header for the Set-Cookie headers of a response (cleared cookies dropped). */
export function cookieHeaders(setCookie: Headers, previous?: Headers): Headers {
  const jar = new Map<string, string>();
  for (const part of (previous?.get('cookie') ?? '').split('; ')) {
    const i = part.indexOf('=');
    if (i > 0) jar.set(part.slice(0, i), part.slice(i + 1));
  }
  for (const line of setCookie.getSetCookie()) {
    const [pair = ''] = line.split(';');
    const i = pair.indexOf('=');
    if (i <= 0) continue;
    const name = pair.slice(0, i);
    const value = pair.slice(i + 1);
    if (value === '' || /max-age=0/i.test(line)) jar.delete(name);
    else jar.set(name, value);
  }
  return new Headers({ cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') });
}

function base32Bytes(text: string): Uint8Array {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of text.replace(/=+$/, '').toUpperCase()) {
    const index = alphabet.indexOf(ch);
    if (index < 0) throw new Error('otpauth secret is not Base32');
    value = ((value << 5) | index) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Uint8Array.from(out);
}

async function verifyChains(auditorUrl: string): Promise<SeedVerification> {
  const client = new pg.Client({ connectionString: auditorUrl });
  await client.connect();
  try {
    const report = await verifyAll(client);
    return {
      ok: report.ok,
      chains: report.chains.chains,
      entries: report.chains.entries,
      anchors: report.anchors.anchors,
      problemCount: report.problemCount,
      problems: report.problems.slice(0, 10).map((p) => `${p.code}: ${p.message}`),
    };
  } finally {
    await client.end().catch(() => undefined);
  }
}

async function countRows(owner: Db): Promise<SeedCounts> {
  const r = await sql<SeedCounts>`
    select (select count(*) from tema.companies)::int as "companies",
           (select count(*) from tema.business_lines)::int as "businessLines",
           (select count(*) from tema.departments)::int as "departments",
           (select count(*) from tema.stages)::int as "stages",
           (select count(*) from tema.slas)::int as "slas",
           (select count(*) from tema.rejection_reasons)::int as "rejectionReasons",
           (select count(*) from tema.config_versions where kind = 'settings')::int as "settingsVersions",
           (select count(*) from tema.config_versions where kind = 'calendar')::int as "calendarVersions",
           (select count(*) from tema.users)::int as "users",
           (select count(distinct user_id) from tema.memberships where role_code <> 'author')::int as "staff",
           (select count(distinct user_id) from tema.memberships where role_code = 'author')::int as "authors",
           (select count(*) from tema.memberships)::int as "memberships",
           (select count(*) from tema.access_codes)::int as "accessCodes",
           (select count(*) from tema.access_codes
             where use_count < max_uses and revoked_at is null and expires_at > now())::int as "openAccessCodes",
           (select count(*) from tema.topics)::int as "topics"`.execute(owner);
  const row = r.rows[0];
  if (!row) throw new Error('count query returned no row');
  return row;
}

/** The seed's own open code, if it is still open (another run cannot show the code itself). */
async function openCodeHint(owner: Db): Promise<{ hint: string; expiresAt: Date } | null> {
  const row = await owner
    .selectFrom('tema.access_codes')
    .select(['code_hint', 'expires_at'])
    .where('label', '=', DEMO_ACCESS_CODES.open.label)
    .where('revoked_at', 'is', null)
    .where('expires_at', '>', new Date())
    .whereRef('use_count', '<', 'max_uses')
    .orderBy('created_at', 'desc')
    .executeTakeFirst();
  return row ? { hint: row.code_hint, expiresAt: row.expires_at } : null;
}

/** Witness files with no anchor in this database come from an earlier one (OPERATIONS.md). */
async function witnessWarnings(dir: string | null, anchors: number): Promise<string[]> {
  if (!dir || anchors > 0) return [];
  let files: string[];
  try {
    files = await readdir(dir);
  } catch {
    return [];
  }
  const count = files.filter((f) => !f.startsWith('.')).length;
  if (count === 0) return [];
  return [
    `the witness directory ${dir} holds ${count} file(s) but this database has no checkpoint yet: they belong to an earlier database. Empty the directory, or \`pnpm audit:verify --witness-dir\` will report witness.anchor_missing.`,
  ];
}

// --------------------------------------------------------------------------------------------------
// Console summary (developer output, English)
// --------------------------------------------------------------------------------------------------

export function formatSeedSummary(s: SeedSummary): string {
  const c = s.counts;
  const lines = [
    `TEMA demo seed: ${s.outcome === 'seeded' ? 'seeded' : 'already seeded, nothing written'} (fictional data only)`,
    `  companies ${c.companies}, business lines ${c.businessLines}, departments ${c.departments}`,
    `  pipeline stages ${c.stages}, stage deadlines ${c.slas}, rejection reasons ${c.rejectionReasons}, settings versions ${c.settingsVersions}, calendar versions ${c.calendarVersions} (${DEMO_DRAFT_LABEL})`,
    `  users ${c.users}: staff ${c.staff} with a second factor, authors ${c.authors}; memberships ${c.memberships}`,
    `  access codes ${c.accessCodes}, open ${c.openAccessCodes}; topics ${c.topics}`,
  ];
  if (s.openAccessCode) {
    const until = s.openAccessCodeExpiresAt ? `, valid until ${s.openAccessCodeExpiresAt.toISOString()}` : '';
    lines.push(`  open access code (shown once): ${s.openAccessCode}${until}`);
  } else if (s.openAccessCodeHint) {
    lines.push(
      `  open access code: shown only by the run that issued it (hint ${s.openAccessCodeHint}); run \`pnpm db:reset\` for a new one`,
    );
  }
  const source =
    s.passwordSource === 'default'
      ? 'the development default from docs/ru/demo/accounts.md'
      : 'the value of TEMA_DEMO_PASSWORD';
  // A later run cannot tell which password the first run used; it only knows today's setting.
  const password = s.outcome === 'seeded' ? source : `as set when the database was seeded (now: ${source})`;
  lines.push(
    `  demo accounts (password: ${password}; staff one-time codes are shown on the sign-in page in demo mode):`,
  );
  const width = Math.max(...s.accounts.map((a) => a.email.length));
  for (const a of s.accounts) {
    lines.push(`    ${a.email.padEnd(width)}  ${a.role.padEnd(17)}  ${a.companyCode}`);
  }
  const v = s.verification;
  lines.push(
    v.ok
      ? `  audit chains: verified (${v.chains} chains, ${v.entries} entries)`
      : `  audit chains: NOT VERIFIED (${v.problemCount} problem(s))`,
  );
  for (const p of v.problems) lines.push(`    ${p}`);
  for (const w of s.warnings) lines.push(`  warning: ${w}`);
  return lines.join('\n');
}
