import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ForbiddenError } from '../src/modules/access/policy';
import type { Actor } from '../src/modules/access/types';
import { AuditInputError, canonicalize, type JsonValue } from '../src/modules/audit';
import { ConfigValidationError, dictionaries } from '../src/modules/config';
import { sql, withActor } from '../src/platform/db';
import { ConflictError } from '../src/platform/errors';
import { uuidv7 } from '../src/platform/ids';
import { actorFor, addCompany, addPerson, auditEntries, type Grant, verifyLog } from './config-fixtures';
import { createTestDatabase, type TestDatabase } from './helpers/test-db';

// Dictionaries service against a real database: the write path (row, revision, audit entry in one
// transaction), authorisation with row-level security as the backstop, optimistic concurrency,
// retirement instead of deletion, and history.

let t: TestDatabase;
const c = { root: '', a: '', b: '' };
const u = { officeA: '', officeHolding: '', curatorA: '', mixed: '', outsider: '' };
let officeA: Actor;
let officeHolding: Actor;
let curatorA: Actor;
let mixed: Actor;
let grants: Record<'officeA' | 'officeHolding' | 'curatorA' | 'mixed', Grant[]>;

const expectDomain = (code: string) => expect.objectContaining({ code });

beforeAll(async () => {
  t = await createTestDatabase();
  c.root = await addCompany(t, 'holding', null);
  c.a = await addCompany(t, 'co-a', c.root);
  c.b = await addCompany(t, 'co-b', c.root);
  grants = {
    officeA: [{ role: 'protocol_office' as const, companyId: c.a }],
    officeHolding: [{ role: 'protocol_office' as const, companyId: c.root }],
    curatorA: [{ role: 'curator' as const, companyId: c.a }],
    // Protocol office in A, only a curator in B: must not be able to write B's dictionaries.
    mixed: [
      { role: 'protocol_office' as const, companyId: c.a },
      { role: 'curator' as const, companyId: c.b },
    ],
  };
  u.officeA = await addPerson(t, 'office-a', grants.officeA);
  u.officeHolding = await addPerson(t, 'office-holding', grants.officeHolding);
  u.curatorA = await addPerson(t, 'curator-a', grants.curatorA);
  u.mixed = await addPerson(t, 'mixed', grants.mixed);
  u.outsider = await addPerson(t, 'outsider-b', [{ role: 'curator', companyId: c.b }]);
  officeA = await actorFor(t, u.officeA, grants.officeA);
  officeHolding = await actorFor(t, u.officeHolding, grants.officeHolding);
  curatorA = await actorFor(t, u.curatorA, grants.curatorA);
  mixed = await actorFor(t, u.mixed, grants.mixed);
});

afterAll(async () => {
  await t?.close();
});

/** SHA-256 of a label's canonical JSON: what a dictionary entry binds as label_sha256. */
const labelSha256 = (name: unknown) =>
  createHash('sha256')
    .update(canonicalize(name as JsonValue))
    .digest('hex');
/** The label hash an audit entry recorded. */
const loggedLabelHash = (entry: { after: unknown } | undefined) =>
  (entry?.after as { label_sha256?: string } | null | undefined)?.label_sha256;
/** The hash of the label a stored revision holds. */
const storedLabelHash = (revision: { data: unknown } | undefined) =>
  labelSha256((revision?.data as { name_i18n?: unknown } | undefined)?.name_i18n);

async function revisionsOf(id: string) {
  return t.owner
    .selectFrom('tema.dictionary_revisions')
    .select(['kind', 'company_id', 'revision', 'data', 'changed_by'])
    .where('entity_id', '=', id)
    .orderBy('revision')
    .execute();
}

describe('creating a department', () => {
  it('writes the row, its first revision and one audit entry, and the chain verifies', async () => {
    const dept = await dictionaries.create(t.app, officeA, 'department', {
      companyId: c.a,
      code: 'Legal',
      name: { en: 'Legal', ru: 'Юридический департамент', kk: '' },
    });
    expect(dept).toMatchObject({
      companyId: c.a,
      code: 'legal',
      name: { en: 'Legal', ru: 'Юридический департамент' },
      headUserId: null,
      active: true,
      revision: 1,
    });
    expect(dept.name).not.toHaveProperty('kk');

    const revisions = await revisionsOf(dept.id);
    expect(revisions).toHaveLength(1);
    expect(revisions[0]).toMatchObject({
      kind: 'department',
      company_id: c.a,
      revision: 1,
      changed_by: u.officeA,
    });
    expect(revisions[0]?.data).toMatchObject({ id: dept.id, code: 'legal', company_id: c.a, revision: 1 });

    const entries = await auditEntries(t, dept.id);
    expect(entries).toEqual([
      {
        company_id: c.a,
        action: 'dictionary.created',
        actor_id: u.officeA,
        actor_role: 'protocol_office',
        subject_type: 'department',
        subject_id: dept.id,
        before: null,
        after: {
          key: 'legal',
          company_id: c.a,
          head_user_id: null,
          label_sha256: labelSha256({ en: 'Legal', ru: 'Юридический департамент' }),
          active: true,
          revision: 1,
        },
      },
    ]);
    // Names are dictionary labels, but they still never enter the log: only their hash does, which
    // binds the stored revision's wording to the chain.
    expect(JSON.stringify(entries)).not.toContain('Legal');
    expect(loggedLabelHash(entries[0])).toBe(storedLabelHash(revisions[0]));

    const report = await verifyLog(t);
    expect(report.problems).toEqual([]);
    expect(report.ok).toBe(true);
  });

  it('refuses company B to the protocol office of company A, and row-level security refuses it too', async () => {
    await expect(
      dictionaries.create(t.app, officeA, 'department', {
        companyId: c.b,
        code: 'finance',
        name: { en: 'Finance' },
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      withActor(t.app, { userId: u.officeA }, (tx) =>
        tx
          .insertInto('tema.departments')
          .values({ company_id: c.b, code: 'finance', name_i18n: { en: 'Finance' }, head_user_id: null })
          .execute(),
      ),
    ).rejects.toThrow(/row-level security/);
    const rows = await t.owner
      .selectFrom('tema.departments')
      .select('id')
      .where('company_id', '=', c.b)
      .execute();
    expect(rows).toEqual([]);
  });

  it('a protocol officer of A who is only a curator in B cannot write B, in code or in the database', async () => {
    await expect(
      dictionaries.create(t.app, mixed, 'department', {
        companyId: c.b,
        code: 'finance',
        name: { en: 'Finance' },
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    // The foundation policy checked the role anywhere; the config migration scopes it to the company.
    await expect(
      withActor(t.app, { userId: u.mixed }, (tx) =>
        tx
          .insertInto('tema.departments')
          .values({ company_id: c.b, code: 'finance', name_i18n: { en: 'Finance' }, head_user_id: null })
          .execute(),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it('row-level security counts a protocol office role only while the person has a second factor', async () => {
    const noFactor = await addPerson(t, 'office-a-no-factor', grants.officeA, { secondFactor: false });
    await expect(
      withActor(t.app, { userId: noFactor }, (tx) =>
        tx
          .insertInto('tema.departments')
          .values({ company_id: c.a, code: 'audit', name_i18n: { en: 'Audit' }, head_user_id: null })
          .execute(),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it('a curator cannot write dictionaries', async () => {
    await expect(
      dictionaries.create(t.app, curatorA, 'department', {
        companyId: c.a,
        code: 'audit',
        name: { en: 'Audit' },
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    const [dept] = await dictionaries.list(t.app, curatorA, 'department', { companyId: c.a });
    expect(dept?.code).toBe('legal');
    if (!dept) throw new Error('expected a department');
    await expect(
      dictionaries.update(t.app, curatorA, 'department', dept.id, { name: { en: 'Law' } }, dept.revision),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      dictionaries.deactivate(t.app, curatorA, 'department', dept.id, dept.revision),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      withActor(t.app, { userId: u.curatorA }, (tx) =>
        tx
          .insertInto('tema.departments')
          .values({ company_id: c.a, code: 'audit', name_i18n: { en: 'Audit' }, head_user_id: null })
          .execute(),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it('turns a duplicate code into errors.dictionary.code_taken, but codes are per company', async () => {
    await expect(
      dictionaries.create(t.app, officeA, 'department', {
        companyId: c.a,
        code: 'legal',
        name: { en: 'Again' },
      }),
    ).rejects.toEqual(expectDomain('errors.dictionary.code_taken'));
    const inB = await dictionaries.create(t.app, officeHolding, 'department', {
      companyId: c.b,
      code: 'legal',
      name: { en: 'Legal' },
    });
    expect(inB.companyId).toBe(c.b);
  });

  it('reports invalid input field by field', async () => {
    const error = await dictionaries
      .create(t.app, officeA, 'department', {
        companyId: c.a,
        code: '-bad code',
        name: { en: '   ', de: 'Recht' },
      } as never)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConfigValidationError);
    expect(error).toMatchObject({ code: 'errors.validation' });
    const issues = (error as ConfigValidationError).issues;
    expect(issues).toEqual(
      expect.arrayContaining([
        { path: 'code', code: 'errors.field.invalid_format', values: {} },
        { path: 'name.en', code: 'errors.field.required', values: {} },
        { path: 'name.de', code: 'errors.field.invalid_format', values: {} },
      ]),
    );
    const tooLong = await dictionaries
      .create(t.app, officeA, 'department', { companyId: c.a, code: 'long', name: { en: 'x'.repeat(201) } })
      .catch((e: unknown) => e);
    expect((tooLong as ConfigValidationError).issues).toEqual([
      { path: 'name.en', code: 'errors.field.too_long', values: { max: 200 } },
    ]);
  });

  it('checks references: an invisible head of department, an inactive company', async () => {
    await expect(
      dictionaries.create(t.app, officeA, 'department', {
        companyId: c.a,
        code: 'sales',
        name: { en: 'Sales' },
        headUserId: u.outsider,
      }),
    ).rejects.toEqual(expectDomain('errors.dictionary.reference_not_found'));
    const head = await dictionaries.create(t.app, officeA, 'department', {
      companyId: c.a,
      code: 'sales',
      name: { en: 'Sales' },
      headUserId: u.curatorA,
    });
    expect(head.headUserId).toBe(u.curatorA);
  });
});

describe('changing an entry', () => {
  it('raises the revision, logs only the changed fields, and refuses a stale revision', async () => {
    const dept = await dictionaries.create(t.app, officeA, 'department', {
      companyId: c.a,
      code: 'treasury',
      name: { en: 'Treasury' },
    });
    const renamed = await dictionaries.update(
      t.app,
      officeA,
      'department',
      dept.id,
      { name: { en: 'Treasury and cash' } },
      1,
    );
    expect(renamed).toMatchObject({ revision: 2, name: { en: 'Treasury and cash' }, code: 'treasury' });

    // Someone still holding revision 1 is refused, whatever they change.
    const stale = await dictionaries
      .update(t.app, officeA, 'department', dept.id, { headUserId: u.curatorA }, 1)
      .catch((e: unknown) => e);
    expect(stale).toBeInstanceOf(ConflictError);
    expect(stale).toMatchObject({ code: 'errors.conflict.stale_revision' });

    const withHead = await dictionaries.update(
      t.app,
      officeA,
      'department',
      dept.id,
      { headUserId: u.curatorA },
      2,
    );
    expect(withHead.revision).toBe(3);

    // Setting the same values again is not a change: no revision, no entry.
    const same = await dictionaries.update(
      t.app,
      officeA,
      'department',
      dept.id,
      { name: { en: 'Treasury and cash' }, headUserId: u.curatorA },
      3,
    );
    expect(same.revision).toBe(3);

    const entries = await auditEntries(t, dept.id);
    expect(entries.map((e) => [e.action, e.before, e.after])).toEqual([
      [
        'dictionary.created',
        null,
        {
          key: 'treasury',
          company_id: c.a,
          head_user_id: null,
          label_sha256: labelSha256({ en: 'Treasury' }),
          active: true,
          revision: 1,
        },
      ],
      [
        'dictionary.updated',
        { revision: 1, label_sha256: labelSha256({ en: 'Treasury' }) },
        { revision: 2, label_sha256: labelSha256({ en: 'Treasury and cash' }) },
      ],
      ['dictionary.updated', { revision: 2, head_user_id: null }, { revision: 3, head_user_id: u.curatorA }],
    ]);
    const revisions = await revisionsOf(dept.id);
    expect(revisions.map((r) => r.revision)).toEqual([1, 2, 3]);
    // Each logged label hash is the hash of the stored revision's label: rewriting the wording of a
    // revision afterwards no longer matches the anchored chain.
    expect(loggedLabelHash(entries[1])).toBe(storedLabelHash(revisions[1]));
    expect(labelSha256({ en: 'Rewritten wording' })).not.toBe(loggedLabelHash(entries[1]));
  });

  it('keeps codes and owners permanent: unknown fields are refused, and the database refuses them too', async () => {
    const [dept] = await dictionaries.list(t.app, officeA, 'department', { companyId: c.a });
    if (!dept) throw new Error('expected a department');
    await expect(
      dictionaries.update(t.app, officeA, 'department', dept.id, { code: 'renamed' } as never, dept.revision),
    ).rejects.toBeInstanceOf(ConfigValidationError);
    await expect(
      withActor(t.app, { userId: u.officeA }, (tx) =>
        sql`update tema.departments set code = 'renamed', revision = revision + 1 where id = ${dept.id}`.execute(
          tx,
        ),
      ),
    ).rejects.toThrow(/permission denied/);
    // Every change raises the revision by exactly one, even for the owner role.
    await expect(
      sql`update tema.departments set name_i18n = '{"en":"Quiet"}' where id = ${dept.id}`.execute(t.owner),
    ).rejects.toThrow(/revision by exactly one/);
  });

  it('rolls the change back when the audit entry cannot be written', async () => {
    // An actor whose request id the audit module refuses: the entry fails after the row was written.
    const broken = { ...officeA, requestId: 'not a valid request id!' };
    await expect(
      dictionaries.create(t.app, broken, 'department', {
        companyId: c.a,
        code: 'probe',
        name: { en: 'Probe' },
      }),
    ).rejects.toBeInstanceOf(AuditInputError);
    const probes = await t.owner
      .selectFrom('tema.departments')
      .select('id')
      .where('code', '=', 'probe')
      .execute();
    expect(probes).toEqual([]);

    const [dept] = await dictionaries.list(t.app, officeA, 'department', { companyId: c.a });
    if (!dept) throw new Error('expected a department');
    const before = await revisionsOf(dept.id);
    await expect(
      dictionaries.update(t.app, broken, 'department', dept.id, { name: { en: 'Changed' } }, dept.revision),
    ).rejects.toBeInstanceOf(AuditInputError);
    const after = await dictionaries.get(t.app, officeA, 'department', dept.id);
    expect(after).toEqual(dept);
    expect(await revisionsOf(dept.id)).toEqual(before);
  });
});

describe('retiring and history', () => {
  it('deactivates without deleting, hides the row from default lists, and reactivates', async () => {
    const dept = await dictionaries.create(t.app, officeA, 'department', {
      companyId: c.a,
      code: 'archive',
      name: { en: 'Archive' },
    });
    const off = await dictionaries.deactivate(t.app, officeA, 'department', dept.id, 1);
    expect(off).toMatchObject({ active: false, revision: 2 });
    expect(await dictionaries.get(t.app, officeA, 'department', dept.id)).toMatchObject({ active: false });

    const active = await dictionaries.list(t.app, officeA, 'department', { companyId: c.a });
    expect(active.map((d) => d.code)).not.toContain('archive');
    const all = await dictionaries.list(t.app, officeA, 'department', {
      companyId: c.a,
      includeInactive: true,
    });
    expect(all.map((d) => d.code)).toContain('archive');

    // Deactivating twice is not a change.
    expect((await dictionaries.deactivate(t.app, officeA, 'department', dept.id, 2)).revision).toBe(2);
    const on = await dictionaries.reactivate(t.app, officeA, 'department', dept.id, 2);
    expect(on).toMatchObject({ active: true, revision: 3 });

    const entries = await auditEntries(t, dept.id);
    expect(entries.slice(1).map((e) => [e.action, e.before, e.after])).toEqual([
      ['dictionary.deactivated', { revision: 1, active: true }, { revision: 2, active: false }],
      ['dictionary.reactivated', { revision: 2, active: false }, { revision: 3, active: true }],
    ]);

    // Rows are never deleted: the application role has no DELETE, and a trigger refuses the owner.
    await expect(
      withActor(t.app, { userId: u.officeA }, (tx) =>
        sql`delete from tema.departments where id = ${dept.id}`.execute(tx),
      ),
    ).rejects.toThrow(/permission denied/);
    await expect(sql`delete from tema.departments where id = ${dept.id}`.execute(t.owner)).rejects.toThrow(
      /insert-only/,
    );
  });

  it('rebuilds every past state of an entry from its revisions', async () => {
    const dept = await dictionaries.create(t.app, officeA, 'department', {
      companyId: c.a,
      code: 'strategy',
      name: { en: 'Strategy' },
    });
    await dictionaries.update(
      t.app,
      officeA,
      'department',
      dept.id,
      { name: { en: 'Strategy', ru: 'Стратегия' } },
      1,
    );
    await dictionaries.update(t.app, officeA, 'department', dept.id, { headUserId: u.officeA }, 2);
    await dictionaries.deactivate(t.app, officeA, 'department', dept.id, 3);
    const current = await dictionaries.get(t.app, officeA, 'department', dept.id);

    const history = await dictionaries.listRevisions(t.app, officeA, 'department', dept.id);
    expect(history.map((h) => h.revision)).toEqual([1, 2, 3, 4]);
    expect(history.every((h) => h.changedBy === u.officeA && h.companyId === c.a)).toBe(true);
    expect(history[0]?.state).toEqual(dept);
    expect(history[1]?.state).toMatchObject({
      revision: 2,
      name: { en: 'Strategy', ru: 'Стратегия' },
      headUserId: null,
    });
    expect(history[2]?.state).toMatchObject({ revision: 3, headUserId: u.officeA, active: true });
    expect(history[3]?.state).toEqual(current);

    // Revisions are insert-only.
    await expect(
      sql`update tema.dictionary_revisions set revision = 9 where entity_id = ${dept.id}`.execute(t.owner),
    ).rejects.toThrow(/insert-only/);
    // History follows the same visibility as the entry.
    const outsider = await actorFor(t, u.outsider, [{ role: 'curator', companyId: c.b }]);
    expect(await dictionaries.listRevisions(t.app, outsider, 'department', dept.id)).toEqual([]);
    await expect(dictionaries.get(t.app, outsider, 'department', dept.id)).rejects.toEqual(
      expectDomain('errors.not_found'),
    );
  });
});

describe('companies', () => {
  it('creates a child only under a company in scope and logs it on the new company’s chain', async () => {
    const child = await dictionaries.create(t.app, officeA, 'company', {
      parentId: c.a,
      code: 'co-a-east',
      name: { en: 'Company A East' },
    });
    expect(child).toMatchObject({ parentId: c.a, code: 'co-a-east', revision: 1 });
    const entries = await auditEntries(t, child.id);
    expect(entries).toMatchObject([
      {
        company_id: child.id,
        action: 'dictionary.created',
        subject_type: 'company',
        after: { parent_id: c.a },
      },
    ]);
    expect((await revisionsOf(child.id))[0]).toMatchObject({ kind: 'company', company_id: child.id });

    await expect(
      dictionaries.create(t.app, officeA, 'company', {
        parentId: c.root,
        code: 'co-c',
        name: { en: 'Company C' },
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      dictionaries.create(t.app, officeA, 'company', {
        parentId: c.a,
        code: 'co-b',
        name: { en: 'Copy of B' },
      }),
    ).rejects.toEqual(expectDomain('errors.dictionary.code_taken'));
  });

  it('keeps the tree whole: the holding stays, and a parent goes only after its active children', async () => {
    const holding = await dictionaries.get(t.app, officeHolding, 'company', c.root);
    await expect(
      dictionaries.deactivate(t.app, officeHolding, 'company', c.root, holding.revision),
    ).rejects.toEqual(expectDomain('errors.dictionary.holding_required'));

    const parent = await dictionaries.create(t.app, officeHolding, 'company', {
      parentId: c.root,
      code: 'co-d',
      name: { en: 'Company D' },
    });
    // The access module derives an actor's scope per request; a new company joins it next request.
    let office = await actorFor(t, u.officeHolding, grants.officeHolding);
    const kid = await dictionaries.create(t.app, office, 'company', {
      parentId: parent.id,
      code: 'co-d-one',
      name: { en: 'Company D One' },
    });
    office = await actorFor(t, u.officeHolding, grants.officeHolding);
    await expect(dictionaries.deactivate(t.app, office, 'company', parent.id, 1)).rejects.toEqual(
      expectDomain('errors.dictionary.has_active_children'),
    );
    await dictionaries.deactivate(t.app, office, 'company', kid.id, 1);
    await dictionaries.deactivate(t.app, office, 'company', parent.id, 1);

    // Nothing new under an inactive company; a child comes back only after its parent.
    await expect(
      dictionaries.create(t.app, office, 'department', {
        companyId: parent.id,
        code: 'ops',
        name: { en: 'Operations' },
      }),
    ).rejects.toEqual(expectDomain('errors.dictionary.reference_inactive'));
    await expect(dictionaries.reactivate(t.app, office, 'company', kid.id, 2)).rejects.toEqual(
      expectDomain('errors.dictionary.reference_inactive'),
    );
    await dictionaries.reactivate(t.app, office, 'company', parent.id, 2);
    expect((await dictionaries.reactivate(t.app, office, 'company', kid.id, 2)).active).toBe(true);
  });
});

describe('holding-wide dictionaries', () => {
  it('stages need the protocol office of the holding and go on the holding’s chain', async () => {
    await expect(
      dictionaries.create(t.app, officeA, 'stage', { code: 'new', name: { en: 'New' }, sortOrder: 10 }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      withActor(t.app, { userId: u.officeA }, (tx) =>
        tx
          .insertInto('tema.stages')
          .values({ code: 'new', name_i18n: { en: 'New' }, sort_order: 10 })
          .execute(),
      ),
    ).rejects.toThrow(/row-level security/);

    const stage = await dictionaries.create(t.app, officeHolding, 'stage', {
      code: 'new',
      name: { en: 'New' },
      sortOrder: 10,
    });
    expect(stage).toMatchObject({ code: 'new', sortOrder: 10, isTerminal: false, revision: 1 });
    expect(await auditEntries(t, stage.id)).toMatchObject([
      { company_id: c.root, after: { key: 'new', sort_order: 10, is_terminal: false } },
    ]);
    expect((await revisionsOf(stage.id))[0]?.company_id).toBeNull();
    // Every signed-in reader sees stages.
    expect((await dictionaries.list(t.app, curatorA, 'stage')).map((s) => s.code)).toEqual(['new']);
    // `new` is a system stage of the pipeline (slice 1.3): it is never deactivated.
    await expect(dictionaries.deactivate(t.app, officeHolding, 'stage', stage.id, 1)).rejects.toEqual(
      expectDomain('errors.dictionary.system_stage'),
    );
  });

  it('rejection reasons: holding-wide ones are listed with a company’s own', async () => {
    const shared = await dictionaries.create(t.app, officeHolding, 'rejection_reason', {
      code: 'not_core',
      name: { en: 'Not our business' },
      sortOrder: 1,
    });
    expect(shared).toMatchObject({ companyId: null, visibleToAuthor: true });
    expect((await auditEntries(t, shared.id))[0]?.company_id).toBe(c.root);
    await expect(
      dictionaries.create(t.app, officeA, 'rejection_reason', {
        code: 'too_small',
        name: { en: 'Too small' },
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    const own = await dictionaries.create(t.app, officeA, 'rejection_reason', {
      companyId: c.a,
      code: 'too_small',
      name: { en: 'Too small' },
      sortOrder: 2,
    });
    expect((await auditEntries(t, own.id))[0]?.company_id).toBe(c.a);
    const forA = await dictionaries.list(t.app, curatorA, 'rejection_reason', { companyId: c.a });
    expect(forA.map((r) => r.code)).toEqual(['not_core', 'too_small']);
  });

  it('deadlines: one per stage and company, only on an active stage', async () => {
    // A company's own stage: the system stages of slice 1.3 (`with_curator` among them) cannot be
    // deactivated.
    const stage = await dictionaries.create(t.app, officeHolding, 'stage', {
      code: 'expert_review',
      name: { en: 'Expert review' },
      sortOrder: 30,
    });
    const sla = await dictionaries.create(t.app, officeHolding, 'sla', {
      stageId: stage.id,
      durationValue: 3,
      durationUnit: 'working_days',
      escalateToRole: 'top_executive',
    });
    expect(sla).toMatchObject({ companyId: null, durationValue: 3, escalateToRole: 'top_executive' });
    expect((await auditEntries(t, sla.id))[0]?.after).toEqual({
      stage_id: stage.id,
      company_id: null,
      duration_value: 3,
      duration_unit: 'working_days',
      escalate_to_role: 'top_executive',
      active: true,
      revision: 1,
    });
    await expect(
      dictionaries.create(t.app, officeHolding, 'sla', {
        stageId: stage.id,
        durationValue: 5,
        durationUnit: 'working_days',
      }),
    ).rejects.toEqual(expectDomain('errors.dictionary.sla_exists'));
    // A company may override the holding-wide deadline.
    const forA = await dictionaries.create(t.app, officeA, 'sla', {
      stageId: stage.id,
      companyId: c.a,
      durationValue: 2,
      durationUnit: 'working_days',
    });
    expect((await auditEntries(t, forA.id))[0]?.company_id).toBe(c.a);

    const updated = await dictionaries.update(t.app, officeHolding, 'sla', sla.id, { durationValue: 4 }, 1);
    expect(updated.durationValue).toBe(4);
    expect((await auditEntries(t, sla.id))[1]).toMatchObject({
      before: { revision: 1, duration_value: 3 },
      after: { revision: 2, duration_value: 4 },
    });

    await dictionaries.deactivate(t.app, officeHolding, 'stage', stage.id, 1);
    await expect(
      dictionaries.create(t.app, officeHolding, 'sla', {
        stageId: stage.id,
        companyId: c.b,
        durationValue: 1,
        durationUnit: 'calendar_days',
      }),
    ).rejects.toEqual(expectDomain('errors.dictionary.reference_inactive'));
    await expect(
      dictionaries.create(t.app, officeHolding, 'sla', {
        stageId: uuidv7(),
        durationValue: 1,
        durationUnit: 'minutes',
      }),
    ).rejects.toEqual(expectDomain('errors.dictionary.reference_not_found'));
  });

  it('business lines name a default curator the protocol office can see', async () => {
    const line = await dictionaries.create(t.app, officeA, 'business_line', {
      companyId: c.a,
      code: 'fuel',
      name: { en: 'Fuel supply' },
      defaultCuratorId: u.curatorA,
    });
    expect(line).toMatchObject({ companyId: c.a, defaultCuratorId: u.curatorA });
    expect((await auditEntries(t, line.id))[0]?.after).toMatchObject({ default_curator_id: u.curatorA });
  });
});

describe('the whole log', () => {
  it('still verifies after every change above', async () => {
    const report = await verifyLog(t);
    expect(report.problems).toEqual([]);
    expect(report.chains.entries).toBeGreaterThan(20);
  });

  it('readers outside the matrix see nothing', async () => {
    const author = await actorFor(t, await addPerson(t, 'author-a', [{ role: 'author', companyId: c.a }]), [
      { role: 'author', companyId: c.a },
    ]);
    await expect(dictionaries.list(t.app, author, 'department')).rejects.toBeInstanceOf(ForbiddenError);
  });
});
