import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ForbiddenError } from '../src/modules/access/policy';
import type { Actor } from '../src/modules/access/types';
import {
  approveCalendar,
  ConfigValidationError,
  getEffectiveCalendar,
  listCalendarVersions,
  proposeCalendar,
  readEffectiveCalendar,
} from '../src/modules/config';
import { withActor } from '../src/platform/db';
import type { CalendarDocument } from '../src/platform/work-calendar';
import { actorFor, addCompany, addPerson, auditEntries, verifyLog } from './config-fixtures';
import { createTestDatabase, type TestDatabase } from './helpers/test-db';
import { expectAuditSameTx } from './support/audit-same-tx';

// Work calendar versions (config_versions kind 'calendar') against a real database: proposal and
// approval with the audit entry in the same transaction, self-approval refused in code and by the
// database, and which version is in force. The tests run in order. Every date is fictional.

let t: TestDatabase;
const c = { root: '', a: '' };
const u = { office: '', officeA: '', topExec: '', curator: '' };
let office: Actor;
let officeA: Actor;
let topExec: Actor;
let curator: Actor;
const v = { first: '', second: '' };

const FICTIONAL: CalendarDocument = {
  schemaVersion: 1,
  weekendDays: [6, 7],
  daysOff: [{ date: '2031-01-15', kind: 'public_holiday' }],
  workingDays: [{ date: '2031-01-18' }],
  source: { kind: 'fictional' },
};

const expectDomain = (code: string) => expect.objectContaining({ code });
const calendarRows = async () =>
  Number(
    (
      await t.owner
        .selectFrom('tema.config_versions')
        .select((eb) => eb.fn.countAll<string>().as('n'))
        .where('kind', '=', 'calendar')
        .executeTakeFirstOrThrow()
    ).n,
  );
const approvalRows = async () =>
  Number(
    (
      await t.owner
        .selectFrom('tema.config_approvals')
        .select((eb) => eb.fn.countAll<string>().as('n'))
        .executeTakeFirstOrThrow()
    ).n,
  );

beforeAll(async () => {
  t = await createTestDatabase();
  c.root = await addCompany(t, 'holding', null);
  c.a = await addCompany(t, 'co-a', c.root);
  const grants = {
    office: [{ role: 'protocol_office' as const, companyId: c.root }],
    officeA: [{ role: 'protocol_office' as const, companyId: c.a }],
    topExec: [{ role: 'top_executive' as const, companyId: c.root }],
    curator: [{ role: 'curator' as const, companyId: c.root }],
  };
  u.office = await addPerson(t, 'office', grants.office);
  u.officeA = await addPerson(t, 'office-a', grants.officeA);
  u.topExec = await addPerson(t, 'top-exec', grants.topExec);
  u.curator = await addPerson(t, 'curator', grants.curator);
  office = await actorFor(t, u.office, grants.office);
  officeA = await actorFor(t, u.officeA, grants.officeA);
  topExec = await actorFor(t, u.topExec, grants.topExec);
  curator = await actorFor(t, u.curator, grants.curator);
});

afterAll(async () => {
  await t?.close();
});

describe('work calendar versions', () => {
  it('has no calendar in force while nothing is stored', async () => {
    await expect(
      withActor(t.app, { userId: u.office }, (tx) => getEffectiveCalendar(tx)),
    ).resolves.toBeNull();
  });

  it('stores a proposal and its audit entry in one transaction', async () => {
    const proposed = await expectAuditSameTx({
      owner: t.owner,
      action: 'config.proposed',
      rows: calendarRows,
      act: () => proposeCalendar(t.app, office, FICTIONAL, 'Fictional calendar for the test'),
    });
    v.first = proposed.id;
    expect(proposed).toMatchObject({ version: 1, status: 'pending', createdBy: u.office });
    const entries = await auditEntries(t, v.first);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ action: 'config.proposed', actor_id: u.office, company_id: c.root });
    expect(entries[0]?.after).toMatchObject({ kind: 'calendar', version: 1, company_id: null });
    // The note stays with the version, never in the log.
    expect(JSON.stringify(entries)).not.toContain('Fictional calendar for the test');
  });

  it('applies the first proposal as a draft until one is approved', async () => {
    const effective = await withActor(t.app, { userId: u.curator }, (tx) => getEffectiveCalendar(tx));
    expect(effective).toMatchObject({
      versionId: v.first,
      version: 1,
      status: 'draft',
      timeZone: 'Asia/Almaty',
    });
    expect(effective?.calendar.isWorkingDay('2031-01-15')).toBe(false);
    expect(effective?.calendar.isWorkingDay('2031-01-18')).toBe(true);
  });

  it('refuses malformed content and a missing note', async () => {
    await expect(
      proposeCalendar(t.app, office, { ...FICTIONAL, weekendDays: [8] }, 'bad weekday'),
    ).rejects.toBeInstanceOf(ConfigValidationError);
    await expect(proposeCalendar(t.app, office, FICTIONAL, '   ')).rejects.toBeInstanceOf(
      ConfigValidationError,
    );
    expect(await calendarRows()).toBe(1);
  });

  it('lets only the holding protocol office propose and only the top executive or protocol office approve', async () => {
    await expect(proposeCalendar(t.app, curator, FICTIONAL, 'curator idea')).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(proposeCalendar(t.app, officeA, FICTIONAL, 'company office')).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(approveCalendar(t.app, curator, v.first)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(approveCalendar(t.app, officeA, v.first)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('refuses self-approval in code, and the database refuses it too', async () => {
    await expect(approveCalendar(t.app, office, v.first)).rejects.toEqual(
      expectDomain('errors.config.self_approval'),
    );
    await expect(
      withActor(t.app, { userId: u.office }, (tx) =>
        tx
          .insertInto('tema.config_approvals')
          .values({ config_version_id: v.first, approved_by: u.office })
          .execute(),
      ),
    ).rejects.toThrow(/row-level security/);
    expect(await approvalRows()).toBe(0);
  });

  it('approves with its audit entry in one transaction and puts the version in force', async () => {
    const approved = await expectAuditSameTx({
      owner: t.owner,
      action: 'config.approved',
      rows: approvalRows,
      act: () => approveCalendar(t.app, topExec, v.first),
    });
    expect(approved).toMatchObject({ id: v.first, status: 'approved', approvedBy: u.topExec });
    await expect(approveCalendar(t.app, topExec, v.first)).rejects.toEqual(
      expectDomain('errors.config.already_approved'),
    );
    const effective = await withActor(t.app, { userId: u.curator }, (tx) => getEffectiveCalendar(tx));
    expect(effective).toMatchObject({ versionId: v.first, status: 'approved' });
  });

  it('keeps the approved version in force while a newer one waits, then switches', async () => {
    const second = await proposeCalendar(
      t.app,
      office,
      { ...FICTIONAL, daysOff: [], workingDays: [] },
      'Fictional calendar without exceptions',
    );
    v.second = second.id;
    const before = await withActor(t.app, { userId: u.office }, (tx) => getEffectiveCalendar(tx));
    expect(before).toMatchObject({ versionId: v.first, status: 'approved' });
    await approveCalendar(t.app, topExec, v.second);
    const after = await withActor(t.app, { userId: u.office }, (tx) => getEffectiveCalendar(tx));
    expect(after).toMatchObject({ versionId: v.second, version: 2, status: 'approved' });
    expect(after?.calendar.isWorkingDay('2031-01-15')).toBe(true);
    const list = await listCalendarVersions(t.app, curator);
    expect(list.map((x) => [x.version, x.status])).toEqual([
      [2, 'approved'],
      [1, 'approved'],
    ]);
  });

  it('gives a reader of the configuration the calendar in force, and nobody else', async () => {
    const forScreen = await readEffectiveCalendar(t.app, curator);
    const inTx = await withActor(t.app, { userId: u.curator }, (tx) => getEffectiveCalendar(tx));
    expect(forScreen).toMatchObject({ versionId: v.second, version: 2, status: 'approved' });
    expect(forScreen?.content).toEqual(inTx?.content);
    await expect(readEffectiveCalendar(t.app, { ...curator, roles: [] })).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });

  it('leaves the settings untouched and keeps the audit log verifiable', async () => {
    const settings = await t.owner
      .selectFrom('tema.config_versions')
      .select('id')
      .where('kind', '=', 'settings')
      .execute();
    expect(settings).toEqual([]);
    const report = await verifyLog(t);
    expect(report.ok).toBe(true);
  });
});
