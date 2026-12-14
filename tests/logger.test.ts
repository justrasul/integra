import { Writable } from 'node:stream';
import pino from 'pino';
import { describe, expect, it } from 'vitest';
import { LOGGER_OPTIONS, serializeError } from '../src/platform/logger';

// The `err` serializer of src/platform/logger.ts (SEC-F04, docs/security/stage-0-check.md; review of
// slice 1.2). A real PostgreSQL unique violation logged the way src/app/_lib/action-errors.ts logs it
// printed its detail ("Key (email)=(…) already exists.") before the serializer; the errors below are
// shaped as the driver raises them, with fictional values only.

const EMAIL = 'fictional.person@example.com';

function databaseError(fields: Record<string, unknown>): Error {
  return Object.assign(new Error(String(fields.message ?? 'database error')), {
    name: 'error',
    severity: 'ERROR',
    ...fields,
  });
}

function logged(fields: Record<string, unknown>): string {
  const lines: string[] = [];
  const sink = new Writable({
    write(chunk, _encoding, done) {
      lines.push(String(chunk));
      done();
    },
  });
  pino(LOGGER_OPTIONS, sink).error(fields, 'unexpected error in a server action');
  return lines.join('');
}

describe('the err serializer', () => {
  it('keeps only the SQLSTATE and object names of a database error: no message, detail or stack', () => {
    const err = databaseError({
      message: 'duplicate key value violates unique constraint "users_email_key"',
      code: '23505',
      detail: `Key (email)=(${EMAIL}) already exists.`,
      where: `SQL statement "insert into tema.users values ('${EMAIL}')"`,
      internalQuery: `select '${EMAIL}'`,
      hint: EMAIL,
      constraint: 'users_email_key',
      routine: '_bt_check_unique',
      schema: 'tema',
      table: 'users',
    });
    expect(serializeError(err)).toEqual({
      type: 'error',
      sqlstate: '23505',
      constraint: 'users_email_key',
      routine: '_bt_check_unique',
      schema: 'tema',
      table: 'users',
    });
    const line = logged({ err, component: 'web', context: 'test' });
    expect(line).not.toContain(EMAIL);
    expect(JSON.parse(line).err).toMatchObject({ sqlstate: '23505', constraint: 'users_email_key' });
  });

  it('drops a value quoted in the message of a database error', () => {
    const err = databaseError({ message: `invalid input syntax for type uuid: "${EMAIL}"`, code: '22P02' });
    expect(logged({ err })).not.toContain(EMAIL);
  });

  it('keeps name, message, code and stack of another error, and serialises its cause the same way', () => {
    const cause = databaseError({
      code: '23514',
      detail: `Failing row contains (${EMAIL})`,
      constraint: 'c',
    });
    const err = Object.assign(new Error('the change could not be saved', { cause }), { code: 'ECONNRESET' });
    const out = serializeError(err) as Record<string, unknown>;
    expect(out).toMatchObject({
      type: 'Error',
      message: 'the change could not be saved',
      errorCode: 'ECONNRESET',
    });
    expect(typeof out.stack).toBe('string');
    expect(out.cause).toEqual({ type: 'error', sqlstate: '23514', constraint: 'c' });
    expect(logged({ err })).not.toContain(EMAIL);
  });

  it('keeps the summary some call sites log instead of the error, and only the SQLSTATE of a database one', () => {
    // errorSummary (src/modules/access/auth-audit.ts) and dbErrorSummary (src/platform/db.ts) log
    // { name, message, code? } under err: seven call sites, the authentication errors among them.
    expect(serializeError({ name: 'APIError', message: 'the session could not be read' })).toEqual({
      type: 'APIError',
      message: 'the session could not be read',
    });
    expect(serializeError({ name: 'Error', message: 'Connection terminated', code: 'ECONNRESET' })).toEqual({
      type: 'Error',
      message: 'Connection terminated',
      errorCode: 'ECONNRESET',
    });
    const dbSummary = {
      name: 'error',
      message: `invalid input syntax for type uuid: "${EMAIL}"`,
      code: '22P02',
    };
    expect(serializeError(dbSummary)).toEqual({ type: 'error', sqlstate: '22P02' });
    expect(logged({ err: dbSummary })).not.toContain(EMAIL);
  });

  it('describes a value that is not an error by its type only', () => {
    expect(serializeError({ email: EMAIL, detail: EMAIL })).toEqual({ type: 'object' });
    expect(serializeError(EMAIL)).toEqual({ type: 'string' });
    expect(serializeError(undefined)).toBeUndefined();
    expect(logged({ err: { detail: EMAIL } })).not.toContain(EMAIL);
  });
});
