import pg from 'pg';
import { verifyAll } from '../src/cli/audit-verifier';
import type { Actor, ActorRole } from '../src/modules/access/types';
import type { RoleCode } from '../src/platform/schema';
import type { TestDatabase } from './helpers/test-db';

// Fictional holding for the configuration tests: a root, two companies A and B, and people with
// roles in them. Rows are arranged with the owner connection; code under test runs as tema_app.

export interface Grant {
  role: RoleCode;
  companyId: string;
}

export async function addCompany(t: TestDatabase, code: string, parentId: string | null): Promise<string> {
  const row = await t.owner
    .insertInto('tema.companies')
    .values({ code, name_i18n: { en: `Company ${code}` }, parent_id: parentId })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

/** A fictional person with memberships. Staff use a second factor unless `secondFactor` is false. */
export async function addPerson(
  t: TestDatabase,
  label: string,
  grants: Grant[],
  { secondFactor = true }: { secondFactor?: boolean } = {},
): Promise<string> {
  const user = await t.owner
    .insertInto('tema.users')
    .values({
      display_name: label,
      email: `${label}@example.test`,
      image: null,
      sso_subject: null,
      sponsor_id: null,
      two_factor_enabled: secondFactor,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  for (const g of grants) {
    await t.owner
      .insertInto('tema.memberships')
      .values({
        user_id: user.id,
        role_code: g.role,
        company_id: g.companyId,
        business_line_id: null,
        department_id: null,
        valid_to: null,
        granted_by: null,
      })
      .execute();
  }
  return user.id;
}

/** Companies under `companyId` (inclusive), as the access module derives a role's scope. */
export async function scopeOf(t: TestDatabase, companyId: string): Promise<string[]> {
  const all = await t.owner.selectFrom('tema.companies').select(['id', 'parent_id']).execute();
  const scope = [companyId];
  for (let i = 0; i < scope.length; i += 1) {
    for (const c of all) if (c.parent_id === scope[i]) scope.push(c.id);
  }
  return scope;
}

/** An Actor as the access module would build it from the person's memberships. */
export async function actorFor(
  t: TestDatabase,
  userId: string,
  grants: Grant[],
  requestId = 'req-config-test',
): Promise<Actor> {
  const roles: ActorRole[] = [];
  for (const g of grants) {
    roles.push({
      role: g.role,
      companyId: g.companyId,
      businessLineId: null,
      departmentId: null,
      maxConfidentiality: 1,
      scopeCompanyIds: await scopeOf(t, g.companyId),
    });
  }
  return {
    userId,
    kind: 'employee',
    locale: 'en',
    twoFactorEnabled: true,
    roles,
    companyIds: [...new Set(roles.flatMap((r) => r.scopeCompanyIds))],
    requestId,
  };
}

/** Runs the independent audit verifier over the auditor's read-only connection. */
export async function verifyLog(t: TestDatabase) {
  const client = new pg.Client({ connectionString: t.urls.auditor });
  await client.connect();
  try {
    return await verifyAll(client);
  } finally {
    await client.end();
  }
}

export async function auditEntries(t: TestDatabase, subjectId: string) {
  return t.auditor
    .selectFrom('audit.entries')
    .select([
      'company_id',
      'action',
      'actor_id',
      'actor_role',
      'subject_type',
      'subject_id',
      'before',
      'after',
    ])
    .where('subject_id', '=', subjectId)
    .orderBy('id')
    .execute();
}
