import type { Executor } from '@/platform/db';

// Reference data for the routing rules (slice 1.4): the active companies among some IDs and the active
// business lines of a company with their names and routing keywords per locale. Dictionary data only,
// never a person: the worker reads these columns by name (20261213180000_worker_reference_columns.sql,
// 20261214231000_routing.sql), the application through the dictionary policies.

/** An active business line with its names and routing keywords per locale. */
export interface RoutingLineEntry {
  id: string;
  companyId: string;
  nameI18n: Record<string, string>;
  keywordsI18n: Record<string, string[]>;
}

/** The IDs among `ids` of companies that exist and are active. */
export async function activeCompanyIds(db: Executor, ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = await db
    .selectFrom('tema.companies')
    .select('id')
    .where('id', 'in', [...ids])
    .where('active', '=', true)
    .execute();
  return new Set(rows.map((r) => r.id));
}

/** The active business lines of a company, by code. */
export async function activeBusinessLines(db: Executor, companyId: string): Promise<RoutingLineEntry[]> {
  const rows = await db
    .selectFrom('tema.business_lines')
    .select(['id', 'company_id', 'name_i18n', 'keywords_i18n'])
    .where('company_id', '=', companyId)
    .where('active', '=', true)
    .orderBy('code')
    .execute();
  return rows.map((r) => ({
    id: r.id,
    companyId: r.company_id,
    nameI18n: r.name_i18n as Record<string, string>,
    keywordsI18n: (r.keywords_i18n ?? {}) as Record<string, string[]>,
  }));
}
