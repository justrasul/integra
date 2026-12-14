import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Actor } from '../src/modules/access/types';
import { appendAudit, listEntries, recordRead, sealPendingReadBatches } from '../src/modules/audit';
import { canonicalize } from '../src/modules/audit/canonical';
import { dictionaries } from '../src/modules/config';
import { sql, type Tx, withActor } from '../src/platform/db';
import { DomainError } from '../src/platform/errors';
import { actorFor, addCompany, addPerson, type Grant, verifyLog } from './config-fixtures';
import { createTestDatabase, type TestDatabase } from './helpers/test-db';

// Company isolation of the audit log, read events and dictionaries for people who hold staff roles in
// one company and only the author role in another (review findings security-01, security-07 and
// audit-append-no-company-scope). Fictional holding H with sibling companies A and B.

let t: TestDatabase;
const c = { h: '', a: '', b: '' };
const p = {
  officeA_authorB: '',
  auditorA_authorB: '',
  execA_authorB: '',
  auditorA_no2fa: '',
  curatorA_authorB: '',
  authorB: '',
  officeB: '',
};
const grants: Record<keyof typeof p, Grant[]> = {
  officeA_authorB: [],
  auditorA_authorB: [],
  execA_authorB: [],
  auditorA_no2fa: [],
  curatorA_authorB: [],
  authorB: [],
  officeB: [],
};
let deptB = '';

async function actor(who: keyof typeof p): Promise<Actor> {
  const a = await actorFor(t, p[who], grants[who]);
  return who === 'auditorA_no2fa' ? { ...a, twoFactorEnabled: false } : a;
}

/** Runs `fn` as tema_app with the person as the transaction's actor. */
function as<T>(who: keyof typeof p, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return withActor(t.app, { userId: p[who] }, fn);
}

async function sqlState(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
    return undefined;
  } catch (error) {
    return (error as { code?: string }).code ?? 'no-code';
  }
}

/**
 * A system entry on a company's chain, as fixture data. Written as the owner (the seed's role): since
 * migration 20261213150000 the application role without an actor appends only its registered audit-job
 * actions on the holding's chain (DL-F05), and access_code.locked comes from a database function.
 */
async function systemEntry(companyId: string, n: number): Promise<void> {
  await t.owner.transaction().execute((tx) =>
    appendAudit(tx, {
      companyId,
      action: 'access_code.locked',
      actor: { id: null, role: 'system' },
      subject: { type: 'access_code', id: null },
      after: { attempt: n },
    }),
  );
}

beforeAll(async () => {
  t = await createTestDatabase();
  c.h = await addCompany(t, 'holding', null);
  c.a = await addCompany(t, 'co-a', c.h);
  c.b = await addCompany(t, 'co-b', c.h);
  const both = (role: Grant['role']): Grant[] => [
    { role, companyId: c.a },
    { role: 'author', companyId: c.b },
  ];
  grants.officeA_authorB = both('protocol_office');
  grants.auditorA_authorB = both('auditor');
  grants.execA_authorB = both('top_executive');
  grants.curatorA_authorB = both('curator');
  grants.auditorA_no2fa = [{ role: 'auditor', companyId: c.a }];
  grants.authorB = [{ role: 'author', companyId: c.b }];
  grants.officeB = [{ role: 'protocol_office', companyId: c.b }];
  for (const who of Object.keys(p) as (keyof typeof p)[]) {
    p[who] = await addPerson(t, who.toLowerCase(), grants[who], { secondFactor: who !== 'auditorA_no2fa' });
  }
  await systemEntry(c.a, 1);
  await systemEntry(c.b, 1);
  await systemEntry(c.b, 2);
  const dept = await dictionaries.create(t.app, await actor('officeB'), 'department', {
    companyId: c.b,
    code: 'b-secret-dept',
    name: { en: 'B secret department' },
  });
  deptB = dept.id;
  // A view of company B by its author, sealed into a batch.
  await as('authorB', (tx) =>
    recordRead(tx, {
      companyId: c.b,
      actorRole: 'author',
      subjectType: 'topic',
      subjectId: 't-1',
      scope: null,
    }),
  );
  await sealPendingReadBatches(t.app, { maxLeaves: 100 });
});

afterAll(async () => {
  await t?.close();
});

describe('row-level security of the audit schema', () => {
  const staff = ['officeA_authorB', 'auditorA_authorB', 'execA_authorB'] as const;

  it.each(staff)(
    'shows %s the log of company A only, never the company where they are an author',
    async (who) => {
      const rows = await as(who, (tx) =>
        sql<{ company_id: string }>`select company_id::text from audit.entries`.execute(tx),
      );
      const companies = new Set(rows.rows.map((r) => r.company_id));
      expect(companies.has(c.b)).toBe(false);
      expect(companies.has(c.a)).toBe(true);
    },
  );

  it('shows an auditor without a second factor no entries, and a plain author none', async () => {
    for (const who of ['auditorA_no2fa', 'authorB', 'curatorA_authorB'] as const) {
      const rows = await as(who, (tx) =>
        sql<{ n: number }>`select count(*)::int as n from audit.entries`.execute(tx),
      );
      expect(rows.rows[0]?.n, who).toBe(0);
    }
  });

  it('keeps read events and read batches of B away from an auditor of A who is an author in B', async () => {
    const events = await as('auditorA_authorB', (tx) =>
      sql<{ n: number }>`select count(*)::int as n from audit.read_events where company_id = ${c.b}`.execute(
        tx,
      ),
    );
    expect(events.rows[0]?.n).toBe(0);
    const batches = await as('auditorA_authorB', (tx) =>
      sql<{ n: number }>`select count(*)::int as n from audit.read_batches where company_id = ${c.b}`.execute(
        tx,
      ),
    );
    expect(batches.rows[0]?.n).toBe(0);
    // Control: the rows exist.
    const all = await sql<{
      n: number;
    }>`select count(*)::int as n from audit.read_batches where company_id = ${c.b}`.execute(t.owner);
    expect(all.rows[0]?.n).toBe(1);
  });

  it('accepts a read event only under a role the actor holds in that company', async () => {
    const insert = (company: string, role: string) =>
      as('auditorA_authorB', (tx) =>
        sql`insert into audit.read_events (company_id, actor_id, actor_role, subject_type, subject_id)
            values (${company}, ${p.auditorA_authorB}, ${role}, 'topic', 't-2')`.execute(tx),
      );
    expect(await sqlState(insert(c.b, 'auditor'))).toBe('42501');
    expect(await sqlState(insert(c.b, 'author'))).toBeUndefined();
    expect(await sqlState(insert(c.a, 'auditor'))).toBeUndefined();
  });
});

describe('audit.append inside an actor-bound transaction', () => {
  const body = (companyId: string, actorId: string | null, role: string | null) =>
    canonicalize({
      v: 1,
      company_id: companyId,
      action: 'access_code.locked',
      actor_id: actorId,
      actor_role: role,
      subject_type: 'access_code',
      subject_id: null,
      before: null,
      after: { attempt: 9 },
      request_id: null,
    });
  const append = (who: keyof typeof p, text: string) =>
    as(who, (tx) => sql`select * from audit.append(${text})`.execute(tx));

  it('refuses a system entry on the chain of a company outside the actor’s companies', async () => {
    expect(await sqlState(append('authorB', body(c.a, null, 'system')))).toBe('42501');
  });

  it('refuses a role the actor does not hold in that company, and accepts the right one', async () => {
    expect(await sqlState(append('auditorA_authorB', body(c.b, p.auditorA_authorB, 'auditor')))).toBe(
      '42501',
    );
    expect(await sqlState(append('auditorA_no2fa', body(c.a, p.auditorA_no2fa, 'auditor')))).toBe('42501');
    expect(
      await sqlState(append('auditorA_authorB', body(c.b, p.auditorA_authorB, 'author'))),
    ).toBeUndefined();
    expect(
      await sqlState(append('auditorA_authorB', body(c.a, p.auditorA_authorB, 'auditor'))),
    ).toBeUndefined();
  });

  it('still lets an actor write account events (no role) on the holding’s chain', async () => {
    expect(await sqlState(append('authorB', body(c.h, p.authorB, null)))).toBeUndefined();
    const report = await verifyLog(t);
    expect(report.problems).toEqual([]);
  });
});

describe('module reads without a company', () => {
  it('listEntries shows only the companies of the actor’s audit.read roles', async () => {
    for (const who of ['officeA_authorB', 'auditorA_authorB', 'execA_authorB'] as const) {
      const entries = await listEntries(t.app, await actor(who), { limit: 50 });
      expect(entries.length, who).toBeGreaterThan(0);
      expect(
        entries.filter((e) => e.companyId === c.b),
        who,
      ).toEqual([]);
    }
  });

  it('dictionaries list, get and listRevisions hide rows of a company where the person is only an author', async () => {
    for (const who of ['curatorA_authorB', 'officeA_authorB', 'auditorA_authorB'] as const) {
      const a = await actor(who);
      const depts = await dictionaries.list(t.app, a, 'department', { includeInactive: true });
      expect(
        depts.map((d) => d.id),
        who,
      ).not.toContain(deptB);
      await expect(dictionaries.get(t.app, a, 'department', deptB), who).rejects.toThrow(DomainError);
      expect(await dictionaries.listRevisions(t.app, a, 'department', deptB), who).toEqual([]);
      const companies = await dictionaries.list(t.app, a, 'company', { includeInactive: true });
      expect(
        companies.map((x) => x.id),
        who,
      ).toEqual([c.a]);
    }
    // Control: the protocol office of B sees it.
    const office = await actor('officeB');
    const own = await dictionaries.list(t.app, office, 'department');
    expect(own.map((d) => d.id)).toContain(deptB);
    expect(await dictionaries.listRevisions(t.app, office, 'department', deptB)).toHaveLength(1);
  });
});
