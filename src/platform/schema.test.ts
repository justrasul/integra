import type { Insertable, Selectable } from 'kysely';
import { describe, expectTypeOf, it } from 'vitest';
import type {
  AuditAnchorsTable,
  AuditEntriesTable,
  AuditReadEventsTable,
  CompaniesTable,
  ConsentsTable,
  MembershipsTable,
} from './schema';

// Row types must select as plain values (review finding data-ops-13). These are compile-time checks:
// `pnpm typecheck` fails when a column with a default selects as a ColumnType object again.

describe('Kysely row types', () => {
  it('select columns with a database default as Date or string', () => {
    expectTypeOf<Selectable<CompaniesTable>['updated_at']>().toEqualTypeOf<Date>();
    expectTypeOf<Selectable<MembershipsTable>['valid_from']>().toEqualTypeOf<Date>();
    expectTypeOf<Selectable<ConsentsTable>['given_at']>().toEqualTypeOf<Date>();
    expectTypeOf<Selectable<AuditReadEventsTable>['at']>().toEqualTypeOf<Date>();
    expectTypeOf<Selectable<AuditEntriesTable>['id']>().toEqualTypeOf<string>();
    expectTypeOf<Selectable<AuditAnchorsTable>['witness_results']>().toEqualTypeOf<unknown[]>();
  });

  it('leave defaults optional on insert and identity columns out of inserts', () => {
    expectTypeOf<Insertable<CompaniesTable>>().toHaveProperty('updated_at');
    expectTypeOf<undefined>().toExtend<Insertable<CompaniesTable>['updated_at']>();
    expectTypeOf<Insertable<AuditAnchorsTable>>().not.toHaveProperty('id');
    expectTypeOf<Insertable<AuditReadEventsTable>>().not.toHaveProperty('id');
  });
});
