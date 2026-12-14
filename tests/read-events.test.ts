import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createDsr, getDsr, grantConsent, listDsrRegister } from '../src/modules/access';
import type { Actor } from '../src/modules/access/types';
import { sql } from '../src/platform/db';
import { actorFor, addCompany, addPerson, type Grant } from './config-fixtures';
import { createTestDatabase, type TestDatabase } from './helpers/test-db';

// Read-lane conventions (docs/plans/stage-1.md §F.0.2): every loader of the table there records exactly
// one read event with its subject_type and scope, in the transaction of the read and before the content
// returns; when the event cannot be written, the loader returns nothing. Slice 1.2 adds the first two
// loaders (Office → Requests and one request); later slices add theirs here. DB; runs here. Fictional
// people and companies.

let t: TestDatabase;
let holding = '';
let coA = '';
let office: Actor;
let officeId = '';
let auditor: Actor;
let auditorId = '';
let requestId = '';

async function person(label: string, grants: Grant[]): Promise<{ id: string; actor: Actor }> {
  const id = await addPerson(t, label, grants, { secondFactor: true });
  return { id, actor: await actorFor(t, id, grants, `req-${label}`) };
}

async function eventsOf(actorId: string) {
  return t.owner
    .selectFrom('audit.read_events')
    .select(['subject_type', 'subject_id', 'scope', 'company_id', 'actor_role'])
    .where('actor_id', '=', actorId)
    .orderBy('id')
    .execute();
}

/** Makes every insert into audit.read_events fail until afterEach drops the trigger. */
async function failReadEvents(): Promise<void> {
  await sql`create function audit.tests_fail_read() returns trigger language plpgsql as $$
    begin raise exception 'read event refused by the test'; end $$`.execute(t.owner);
  await sql`create trigger zz_tests_fail_read before insert on audit.read_events
    for each row execute function audit.tests_fail_read()`.execute(t.owner);
}

beforeAll(async () => {
  t = await createTestDatabase();
  holding = await addCompany(t, 'holding', null);
  coA = await addCompany(t, 'co-a', holding);
  const o = await person('office', [{ role: 'protocol_office', companyId: holding }]);
  office = o.actor;
  officeId = o.id;
  const a = await person('auditor', [{ role: 'auditor', companyId: coA }]);
  auditor = a.actor;
  auditorId = a.id;
  const author = await person('author', [{ role: 'author', companyId: coA }]);
  await grantConsent(t.app, author.actor, { personalData: true, aiProcessing: false, locale: 'en' });
  requestId = (await createDsr(t.app, author.actor, { kind: 'access' })).id;
});
afterEach(async () => {
  await sql`drop trigger if exists zz_tests_fail_read on audit.read_events`.execute(t.owner);
  await sql`drop function if exists audit.tests_fail_read()`.execute(t.owner);
});
afterAll(async () => {
  await t?.close();
});

describe('dsr.register_viewed: Office → Requests', () => {
  it('records one list event for the scope company', async () => {
    const before = (await eventsOf(officeId)).length;
    const rows = await listDsrRegister(t.app, office, { companyId: holding });
    expect(rows.map((r) => r.id)).toContain(requestId);
    const events = (await eventsOf(officeId)).slice(before);
    expect(events).toEqual([
      {
        subject_type: 'dsr_register',
        subject_id: holding,
        scope: 'list:subtree',
        company_id: holding,
        actor_role: 'protocol_office',
      },
    ]);
  });

  it('returns nothing when the read event cannot be written', async () => {
    await failReadEvents();
    await expect(listDsrRegister(t.app, office, { companyId: holding })).rejects.toThrow(
      /read event refused by the test/,
    );
  });
});

describe('dsr.viewed: one request opened', () => {
  it('records one detail event per request, by the reach of the role', async () => {
    const before = (await eventsOf(officeId)).length;
    const row = await getDsr(t.app, office, requestId);
    expect(row.id).toBe(requestId);
    expect((await eventsOf(officeId)).slice(before)).toEqual([
      {
        subject_type: 'data_subject_request',
        subject_id: requestId,
        scope: 'detail:subtree',
        company_id: coA,
        actor_role: 'protocol_office',
      },
    ]);
    const auditorBefore = (await eventsOf(auditorId)).length;
    await getDsr(t.app, auditor, requestId);
    expect((await eventsOf(auditorId)).slice(auditorBefore)).toEqual([
      {
        subject_type: 'data_subject_request',
        subject_id: requestId,
        scope: 'detail:company',
        company_id: coA,
        actor_role: 'auditor',
      },
    ]);
  });

  it('returns nothing when the read event cannot be written', async () => {
    const before = (await eventsOf(officeId)).length;
    await failReadEvents();
    let returned: unknown;
    await expect(
      getDsr(t.app, office, requestId).then((r) => {
        returned = r;
        return r;
      }),
    ).rejects.toThrow(/read event refused by the test/);
    expect(returned).toBeUndefined();
    expect((await eventsOf(officeId)).length).toBe(before);
  });
});
