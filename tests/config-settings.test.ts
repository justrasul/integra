import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ForbiddenError } from '../src/modules/access/policy';
import type { Actor } from '../src/modules/access/types';
import { AuditInputError } from '../src/modules/audit';
import {
  approveSettings,
  ConfigValidationError,
  DRAFT_SETTINGS_V1,
  DRAFT_SETTINGS_V2,
  getEffectiveSettings,
  listSettingsVersions,
  proposeCalendar,
  proposeSettings,
  type SettingsV2,
  settingsSchema,
  upgradeSettings,
} from '../src/modules/config';
import { withActor } from '../src/platform/db';
import { uuidv7 } from '../src/platform/ids';
import { actorFor, addCompany, addPerson, auditEntries, verifyLog } from './config-fixtures';
import { createTestDatabase, type TestDatabase } from './helpers/test-db';

// Versioned settings against a real database: the built-in draft, proposals that take effect only
// after a second person approves them, the database refusing self-approval, and which version is in
// force for a company. The tests run in order and build on each other's versions.

let t: TestDatabase;
const c = { root: '', a: '', a1: '', b: '' };
const u = { officeHolding: '', officeA: '', topExec: '', curatorA: '' };
let officeHolding: Actor;
let officeA: Actor;
let topExec: Actor;
let curatorA: Actor;
const v = { baseline: '', holding2: '', a1: '' };

const expectDomain = (code: string) => expect.objectContaining({ code });

/** The draft with the band thresholds changed: a fictional proposal. */
function withBands(flying: number, workable: number, raw: number): SettingsV2 {
  const next = structuredClone(DRAFT_SETTINGS_V2);
  next.temaMeter.bands = { flying, workable, raw };
  return next;
}

async function settingsRows() {
  return t.owner
    .selectFrom('tema.config_versions')
    .select(['id', 'company_id', 'version', 'created_by'])
    .where('kind', '=', 'settings')
    .orderBy('created_at')
    .execute();
}

beforeAll(async () => {
  t = await createTestDatabase();
  c.root = await addCompany(t, 'holding', null);
  c.a = await addCompany(t, 'co-a', c.root);
  c.a1 = await addCompany(t, 'co-a-one', c.a);
  c.b = await addCompany(t, 'co-b', c.root);
  const grants = {
    officeHolding: [{ role: 'protocol_office' as const, companyId: c.root }],
    officeA: [{ role: 'protocol_office' as const, companyId: c.a }],
    topExec: [{ role: 'top_executive' as const, companyId: c.root }],
    curatorA: [{ role: 'curator' as const, companyId: c.a }],
  };
  u.officeHolding = await addPerson(t, 'office-holding', grants.officeHolding);
  u.officeA = await addPerson(t, 'office-a', grants.officeA);
  u.topExec = await addPerson(t, 'top-exec', grants.topExec);
  u.curatorA = await addPerson(t, 'curator-a', grants.curatorA);
  officeHolding = await actorFor(t, u.officeHolding, grants.officeHolding);
  officeA = await actorFor(t, u.officeA, grants.officeA);
  topExec = await actorFor(t, u.topExec, grants.topExec);
  curatorA = await actorFor(t, u.curatorA, grants.curatorA);
});

afterAll(async () => {
  await t?.close();
});

describe('settings', () => {
  it('ships a draft that fits the schema and applies it while nothing is stored', async () => {
    expect(settingsSchema.safeParse(DRAFT_SETTINGS_V1).success).toBe(true);
    expect(settingsSchema.safeParse(DRAFT_SETTINGS_V2).success).toBe(true);
    const effective = await getEffectiveSettings(t.app);
    expect(effective).toEqual({
      versionId: null,
      version: 0,
      companyId: null,
      status: 'draft',
      stored: DRAFT_SETTINGS_V2,
      content: DRAFT_SETTINGS_V2,
    });
    // A copy: a caller that changes it does not change the shipped draft.
    effective.content.temaMeter.bands.flying = 99;
    effective.stored.temaMeter.bands.flying = 98;
    expect(DRAFT_SETTINGS_V2.temaMeter.bands.flying).toBe(75);
  });

  it('treats the stored first holding-wide version as the draft in force until something is approved', async () => {
    // The seed stores the draft this way: holding-wide version 1, no author, no approval.
    const row = await t.owner
      .insertInto('tema.config_versions')
      .values({
        kind: 'settings',
        company_id: null,
        version: 1,
        content: JSON.stringify(DRAFT_SETTINGS_V1),
        note: 'draft shipped with the release',
        created_by: null,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    v.baseline = row.id;
    const effective = await getEffectiveSettings(t.app);
    expect(effective).toMatchObject({ versionId: v.baseline, version: 1, companyId: null, status: 'draft' });
    // Stored as schema version 1 and read as version 2 with the safe defaults.
    expect(effective.stored).toEqual(DRAFT_SETTINGS_V1);
    expect(effective.content).toEqual(upgradeSettings(DRAFT_SETTINGS_V1));
    expect(effective.content.ai.enabled).toBe(false);
    // A company with nothing of its own falls back to the holding.
    expect((await getEffectiveSettings(t.app, { companyId: c.a1 })).versionId).toBe(v.baseline);
  });

  it('rejects content that does not fit the schema, naming the fields', async () => {
    const before = await settingsRows();
    const bad = { ...withBands(50, 75, 25), extra: true };
    const error = await proposeSettings(t.app, officeHolding, bad, 'bands upside down').catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(ConfigValidationError);
    expect((error as ConfigValidationError).issues).toEqual(
      expect.arrayContaining([
        { path: 'extra', code: 'errors.field.invalid_format', values: {} },
        { path: 'temaMeter.bands', code: 'errors.field.invalid_format', values: {} },
      ]),
    );
    await expect(proposeSettings(t.app, officeHolding, DRAFT_SETTINGS_V2, '   ')).rejects.toBeInstanceOf(
      ConfigValidationError,
    );
    // A new proposal is always schema version 2: no new version 1 document is written.
    const v1 = await proposeSettings(t.app, officeHolding, DRAFT_SETTINGS_V1, 'old shape').catch(
      (e: unknown) => e,
    );
    expect(v1).toBeInstanceOf(ConfigValidationError);
    expect((v1 as ConfigValidationError).issues).toContainEqual(
      expect.objectContaining({ path: 'schemaVersion' }),
    );
    expect(await settingsRows()).toEqual(before);
  });

  it('stores a proposal as the next version, logs it, and keeps it out of force until approved', async () => {
    const proposal = await proposeSettings(t.app, officeHolding, withBands(80, 55, 30), 'raise the bands');
    v.holding2 = proposal.id;
    expect(proposal).toMatchObject({
      version: 2,
      companyId: null,
      note: 'raise the bands',
      createdBy: u.officeHolding,
      status: 'pending',
      approvedBy: null,
      approvedAt: null,
    });

    const entries = await auditEntries(t, proposal.id);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      company_id: c.root,
      action: 'config.proposed',
      actor_id: u.officeHolding,
      actor_role: 'protocol_office',
      subject_type: 'config_version',
      before: null,
      after: { kind: 'settings', version: 2, company_id: null },
    });
    expect(entries[0]?.after).toHaveProperty('content_sha256', expect.stringMatching(/^[0-9a-f]{64}$/));
    // The note is free text: it stays with the version and never enters the log.
    expect(JSON.stringify(entries)).not.toContain('raise the bands');

    const effective = await getEffectiveSettings(t.app);
    expect(effective).toMatchObject({ versionId: v.baseline, version: 1, status: 'draft' });
  });

  it('refuses self-approval in code, and the database refuses it too', async () => {
    await expect(approveSettings(t.app, officeHolding, v.holding2)).rejects.toEqual(
      expectDomain('errors.config.self_approval'),
    );
    await expect(
      withActor(t.app, { userId: u.officeHolding }, (tx) =>
        tx
          .insertInto('tema.config_approvals')
          .values({ config_version_id: v.holding2, approved_by: u.officeHolding })
          .execute(),
      ),
    ).rejects.toThrow(/row-level security/);
    const approvals = await t.owner.selectFrom('tema.config_approvals').select('id').execute();
    expect(approvals).toEqual([]);
  });

  it('lets only the protocol office propose and only the top executive or protocol office approve', async () => {
    await expect(
      proposeSettings(t.app, curatorA, withBands(90, 60, 30), 'curator idea'),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(approveSettings(t.app, curatorA, v.holding2)).rejects.toBeInstanceOf(ForbiddenError);
    // Holding-wide settings need the protocol office of the holding, not of one company.
    await expect(
      proposeSettings(t.app, officeA, withBands(90, 60, 30), 'holding change'),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      proposeSettings(t.app, officeA, withBands(90, 60, 30), 'for B', { companyId: c.b }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(approveSettings(t.app, officeA, v.holding2)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(approveSettings(t.app, topExec, uuidv7())).rejects.toEqual(expectDomain('errors.not_found'));
  });

  it('refuses a person without the role before it checks the document, naming no field (WEB-F09)', async () => {
    // Content that would fail the schema: the refusal must still be the no-access one.
    const invalid = { schemaVersion: 2, temaMeter: 'not an object' };
    const refusal = await proposeSettings(t.app, curatorA, invalid, 'curator idea').catch((e: unknown) => e);
    expect(refusal).toBeInstanceOf(ForbiddenError);
    expect(refusal).not.toBeInstanceOf(ConfigValidationError);
    const calendarRefusal = await proposeCalendar(
      t.app,
      curatorA,
      { schemaVersion: 7 },
      'curator idea',
    ).catch((e: unknown) => e);
    expect(calendarRefusal).toBeInstanceOf(ForbiddenError);
    // The role holder still gets the field errors.
    await expect(proposeSettings(t.app, officeHolding, invalid, 'office idea')).rejects.toBeInstanceOf(
      ConfigValidationError,
    );
  });

  it('puts a version in force once another person approves it, and logs the approval', async () => {
    const approved = await approveSettings(t.app, topExec, v.holding2);
    expect(approved).toMatchObject({ id: v.holding2, version: 2, status: 'approved', approvedBy: u.topExec });
    expect(approved.approvedAt).toBeInstanceOf(Date);

    const effective = await getEffectiveSettings(t.app);
    expect(effective).toMatchObject({
      versionId: v.holding2,
      version: 2,
      companyId: null,
      status: 'approved',
    });
    expect(effective.content.temaMeter.bands).toEqual({ flying: 80, workable: 55, raw: 30 });

    const entries = await auditEntries(t, v.holding2);
    expect(entries.map((e) => e.action)).toEqual(['config.proposed', 'config.approved']);
    expect(entries[1]).toMatchObject({
      company_id: c.root,
      actor_id: u.topExec,
      actor_role: 'top_executive',
      before: { version: 2, approved: false },
      after: { version: 2, approved: true, company_id: null },
    });
  });

  it('refuses to approve a version twice or one older than the version in force', async () => {
    await expect(approveSettings(t.app, topExec, v.holding2)).rejects.toEqual(
      expectDomain('errors.config.already_approved'),
    );
    await expect(approveSettings(t.app, topExec, v.baseline)).rejects.toEqual(
      expectDomain('errors.config.superseded'),
    );
  });

  it('refuses to approve a stored version that no longer fits the schema', async () => {
    const row = await t.owner
      .insertInto('tema.config_versions')
      .values({
        kind: 'settings',
        company_id: null,
        version: 3,
        content: JSON.stringify({ schemaVersion: 1 }),
        note: null,
        created_by: null,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await expect(approveSettings(t.app, topExec, row.id)).rejects.toEqual(
      expectDomain('errors.config.invalid'),
    );
    expect((await getEffectiveSettings(t.app)).versionId).toBe(v.holding2);
  });

  it('rolls a proposal back when its audit entry cannot be written', async () => {
    const before = await settingsRows();
    const broken = { ...officeHolding, requestId: 'not a valid request id!' };
    await expect(
      proposeSettings(t.app, broken, withBands(85, 60, 35), 'never stored'),
    ).rejects.toBeInstanceOf(AuditInputError);
    expect(await settingsRows()).toEqual(before);
  });

  it('lets a company override the holding for itself and its subsidiaries', async () => {
    const own = await proposeSettings(t.app, officeA, withBands(70, 45, 20), 'company A bands', {
      companyId: c.a,
    });
    v.a1 = own.id;
    expect(own).toMatchObject({ version: 1, companyId: c.a, status: 'pending' });
    const proposed = await auditEntries(t, own.id);
    expect(proposed).toHaveLength(1);
    expect(proposed[0]).toMatchObject({
      company_id: c.a,
      action: 'config.proposed',
      actor_role: 'protocol_office',
    });

    // Pending: the holding's version still applies to A.
    expect((await getEffectiveSettings(t.app, { companyId: c.a })).versionId).toBe(v.holding2);

    await approveSettings(t.app, officeHolding, own.id);
    const forA = await getEffectiveSettings(t.app, { companyId: c.a });
    expect(forA).toMatchObject({ versionId: own.id, version: 1, companyId: c.a, status: 'approved' });
    expect(forA.content.temaMeter.bands).toEqual({ flying: 70, workable: 45, raw: 20 });
    expect((await getEffectiveSettings(t.app, { companyId: c.a1 })).versionId).toBe(own.id);
    expect((await getEffectiveSettings(t.app, { companyId: c.b })).versionId).toBe(v.holding2);
    expect((await getEffectiveSettings(t.app, { companyId: c.root })).versionId).toBe(v.holding2);
    expect((await getEffectiveSettings(t.app)).versionId).toBe(v.holding2);
    const approved = await auditEntries(t, own.id);
    expect(approved[1]).toMatchObject({
      company_id: c.a,
      action: 'config.approved',
      actor_id: u.officeHolding,
    });
  });

  it('inside a person’s transaction, answers only for companies in their scope', async () => {
    const inScope = await withActor(t.app, { userId: u.officeA }, (tx) =>
      getEffectiveSettings(tx, { companyId: c.a1 }),
    );
    expect(inScope.versionId).toBe(v.a1);
    await expect(
      withActor(t.app, { userId: u.officeA }, (tx) => getEffectiveSettings(tx, { companyId: c.b })),
    ).rejects.toEqual(expectDomain('errors.forbidden'));
    await expect(getEffectiveSettings(t.app, { companyId: uuidv7() })).rejects.toEqual(
      expectDomain('errors.not_found'),
    );
    await expect(getEffectiveSettings(t.app, { companyId: 'not-an-id' })).rejects.toEqual(
      expectDomain('errors.not_found'),
    );
  });

  it('lists the versions of a scope, newest first, with their approvals', async () => {
    const holding = await listSettingsVersions(t.app, curatorA);
    expect(holding.map((x) => [x.version, x.status])).toEqual([
      [3, 'pending'],
      [2, 'approved'],
      [1, 'pending'],
    ]);
    expect(holding[1]).toMatchObject({ approvedBy: u.topExec, note: 'raise the bands' });
    const forA = await listSettingsVersions(t.app, officeA, { companyId: c.a });
    expect(forA.map((x) => [x.id, x.status])).toEqual([[v.a1, 'approved']]);
    await expect(listSettingsVersions(t.app, officeA, { companyId: c.b })).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });

  it('leaves an audit log that the independent verifier accepts', async () => {
    const report = await verifyLog(t);
    expect(report.problems).toEqual([]);
    expect(report.ok).toBe(true);
  });
});
