import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadActor } from '../src/modules/access/actor';
import { endMembership, grantMembership } from '../src/modules/access/memberships';
import { ForbiddenError } from '../src/modules/access/policy';
import type { Actor } from '../src/modules/access/types';
import { setUserLocale } from '../src/modules/access/users';
import { ConflictError, DomainError } from '../src/platform/errors';
import { addMembership, entriesFor, expectChainsValid } from './access-fixtures';
import { addCompany, addPerson } from './config-fixtures';
import { createTestDatabase, type TestDatabase } from './helpers/test-db';

// Granting and ending roles (protocol office of the company, never for oneself, never above one's
// own level) and a person's own language setting; every change is logged in its transaction.

let t: TestDatabase;
let holding: string;
let companyA: string;
let companyB: string;
let office: Actor;
let curator: Actor;
let personId: string;

async function staff(
  label: string,
  role: Parameters<typeof addMembership>[2],
  companyId: string,
  level: number,
) {
  const id = await addPerson(t, label, []);
  await addMembership(t, id, role, companyId, level);
  const actor = await loadActor(t.app, id, `req-${label}`);
  if (!actor) throw new Error('actor not loaded');
  return actor;
}

async function errorOf(p: Promise<unknown>): Promise<DomainError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof DomainError) return e;
    throw e;
  }
  throw new Error('expected a DomainError');
}

beforeAll(async () => {
  t = await createTestDatabase();
  holding = await addCompany(t, 'holding', null);
  companyA = await addCompany(t, 'company-a', holding);
  companyB = await addCompany(t, 'company-b', holding);
  office = await staff('office-a', 'protocol_office', companyA, 2);
  curator = await staff('curator-a', 'curator', companyA, 2);
  personId = await addPerson(t, 'new-colleague', []);
});

afterAll(async () => {
  await t.close();
});

describe('memberships', () => {
  let membershipId: string;

  it('the protocol office grants a role in its company; it is logged and takes effect', async () => {
    const r = await grantMembership(t.app, office, {
      userId: personId,
      role: 'curator',
      companyId: companyA,
      maxConfidentiality: 2,
    });
    membershipId = r.id;
    const row = await t.owner
      .selectFrom('tema.memberships')
      .selectAll()
      .where('id', '=', r.id)
      .executeTakeFirstOrThrow();
    expect(row).toMatchObject({
      user_id: personId,
      role_code: 'curator',
      company_id: companyA,
      max_confidentiality: 2,
      granted_by: office.userId,
    });
    expect(await entriesFor(t, r.id)).toEqual([
      expect.objectContaining({
        company_id: companyA,
        action: 'membership.granted',
        actor_id: office.userId,
        actor_role: 'protocol_office',
        after: expect.objectContaining({ user_id: personId, role: 'curator', max_confidentiality: 2 }),
      }),
    ]);
    const actor = await loadActor(t.app, personId);
    expect(actor?.roles.map((x) => x.role)).toEqual(['curator']);
    await expectChainsValid(t);
  });

  it('refuses other companies, oneself, higher levels, other roles and unknown references', async () => {
    await expect(
      grantMembership(t.app, office, { userId: personId, role: 'author', companyId: companyB }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    const own = await errorOf(
      grantMembership(t.app, office, { userId: office.userId, role: 'auditor', companyId: companyA }),
    );
    expect(own.code).toBe('errors.access.own_membership');
    const high = await errorOf(
      grantMembership(t.app, office, {
        userId: personId,
        role: 'auditor',
        companyId: companyA,
        maxConfidentiality: 3,
      }),
    );
    expect(high.code).toBe('errors.access.level_too_high');
    await expect(
      grantMembership(t.app, curator, { userId: personId, role: 'author', companyId: companyA }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    const unknownUser = await errorOf(
      grantMembership(t.app, office, {
        userId: '00000000-0000-7000-8000-000000000999',
        role: 'author',
        companyId: companyA,
      }),
    );
    expect([unknownUser.code, unknownUser.values.field]).toEqual(['errors.not_found', 'userId']);
    const unknownDepartment = await errorOf(
      grantMembership(t.app, office, {
        userId: personId,
        role: 'department_member',
        companyId: companyA,
        departmentId: '00000000-0000-7000-8000-000000000998',
      }),
    );
    expect([unknownDepartment.code, unknownDepartment.values.field]).toEqual([
      'errors.not_found',
      'departmentId',
    ]);
  });

  it('row-level security backs the policy: a forged actor cannot grant in another company or above its level', async () => {
    const forged: Actor = {
      ...office,
      roles: office.roles.map((r) => ({
        ...r,
        scopeCompanyIds: [companyA, companyB],
        maxConfidentiality: 3,
      })),
    };
    await expect(
      grantMembership(t.app, forged, { userId: personId, role: 'author', companyId: companyB }),
    ).rejects.toMatchObject({
      code: '42501',
    });
    await expect(
      grantMembership(t.app, forged, {
        userId: personId,
        role: 'auditor',
        companyId: companyA,
        maxConfidentiality: 3,
      }),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('the protocol office ends a membership once; it is logged and the role is gone', async () => {
    await expect(endMembership(t.app, curator, membershipId)).rejects.toBeInstanceOf(ForbiddenError);
    await endMembership(t.app, office, membershipId);
    await expect(endMembership(t.app, office, membershipId)).rejects.toBeInstanceOf(ConflictError);
    expect((await entriesFor(t, membershipId)).map((e) => e.action)).toEqual([
      'membership.granted',
      'membership.ended',
    ]);
    expect((await loadActor(t.app, personId))?.roles).toEqual([]);
    const ownMembership = office.roles[0];
    const ownId = await t.owner
      .selectFrom('tema.memberships')
      .select('id')
      .where('user_id', '=', office.userId)
      .where('company_id', '=', ownMembership?.companyId ?? companyA)
      .executeTakeFirstOrThrow();
    await expect(endMembership(t.app, office, ownId.id)).rejects.toMatchObject({
      code: 'errors.access.own_membership',
    });
    await expect(endMembership(t.app, office, 'nope')).rejects.toMatchObject({ code: 'errors.not_found' });
    await expectChainsValid(t);
  });
});

describe('a person’s language', () => {
  it('is set by the person, logged on the holding chain, and only to an offered locale', async () => {
    await setUserLocale(t.app, curator, 'kk');
    const row = await t.owner
      .selectFrom('tema.users')
      .select('locale')
      .where('id', '=', curator.userId)
      .executeTakeFirstOrThrow();
    expect(row.locale).toBe('kk');
    const entries = (await entriesFor(t, curator.userId)).filter((e) => e.action === 'user.locale_changed');
    expect(entries).toEqual([
      expect.objectContaining({
        company_id: holding,
        actor_id: curator.userId,
        before: { locale: 'en' },
        after: { locale: 'kk' },
        request_id: 'req-curator-a',
      }),
    ]);
    await setUserLocale(t.app, curator, 'kk');
    expect(
      (await entriesFor(t, curator.userId)).filter((e) => e.action === 'user.locale_changed'),
    ).toHaveLength(1);
    await expect(setUserLocale(t.app, curator, 'xx')).rejects.toMatchObject({
      code: 'errors.field.invalid_format',
    });
    await expectChainsValid(t);
  });
});
