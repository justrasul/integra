import { expect } from 'vitest';
import { type Db, sql } from '../../src/platform/db';

// "Audit in the same transaction" (docs/plans/stage-1.md §F.0; skill audit-log, "Adding a new action").
//
// 1. Failure: a test-only trigger makes the insert of the expected audit entry fail. The action must
//    fail, and afterwards neither its rows nor any audit entry exist: the log entry and the change are
//    one transaction.
// 2. Success: the trigger is gone; the action succeeds and adds exactly the expected audit action(s),
//    nothing else.
//
// `owner` is the test database's owner handle: it creates and drops the trigger and counts rows past
// row-level security. Use a fresh test database per file: the trigger is dropped even when the case
// throws, but concurrent writers in the same database would disturb the counts.

export interface AuditSameTxCase<T> {
  owner: Db;
  /** The audit action the step must write (the trigger fails exactly this action). */
  action: string;
  /** Every audit action the successful step writes, in any order; defaults to `[action]`. */
  actions?: readonly string[];
  /** Counts the rows the step changes, e.g. `select count(*) from tema.job_outbox`. Same before and after the failure. */
  rows: (owner: Db) => Promise<number>;
  /** The state-changing step. Called twice: once to fail, once to succeed. */
  act: () => Promise<T>;
}

const FAIL_FN = 'tests_audit_same_tx_fail';
const FAIL_TRIGGER = 'zz_tests_audit_same_tx_fail';

async function auditActions(owner: Db, afterId: string): Promise<string[]> {
  const { rows } = await sql<{ action: string }>`
    select action from audit.entries where id > ${afterId}::bigint order by id`.execute(owner);
  return rows.map((r) => r.action);
}

async function lastAuditId(owner: Db): Promise<string> {
  const { rows } = await sql<{
    id: string;
  }>`select coalesce(max(id), 0)::text as id from audit.entries`.execute(owner);
  return rows[0]?.id ?? '0';
}

/** Runs both halves; returns the successful step's result. */
export async function expectAuditSameTx<T>(c: AuditSameTxCase<T>): Promise<T> {
  const expected = [...(c.actions ?? [c.action])].sort();

  // 1. The entry cannot be written: the step fails and leaves nothing behind.
  const rowsBefore = await c.rows(c.owner);
  const idBefore = await lastAuditId(c.owner);
  await sql`
    create or replace function audit.${sql.raw(FAIL_FN)}() returns trigger language plpgsql as $$
    begin
      raise exception 'audit entry refused by the test (audit-same-tx)' using errcode = 'P0001';
    end $$`.execute(c.owner);
  await sql`
    create trigger ${sql.raw(FAIL_TRIGGER)} before insert on audit.entries
    for each row when (new.action = ${sql.lit(c.action)})
    execute function audit.${sql.raw(FAIL_FN)}()`.execute(c.owner);
  try {
    await expect(c.act(), 'the step must fail when its audit entry cannot be written').rejects.toThrow();
  } finally {
    await sql`drop trigger if exists ${sql.raw(FAIL_TRIGGER)} on audit.entries`.execute(c.owner);
    await sql`drop function if exists audit.${sql.raw(FAIL_FN)}()`.execute(c.owner);
  }
  expect(await c.rows(c.owner), 'rows after the failed step').toBe(rowsBefore);
  expect(await auditActions(c.owner, idBefore), 'audit entries after the failed step').toEqual([]);

  // 2. The entry can be written: the step succeeds with exactly the expected entries.
  const result = await c.act();
  expect((await auditActions(c.owner, idBefore)).sort(), 'audit actions of the step').toEqual(expected);
  return result;
}
