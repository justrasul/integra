import pino from 'pino';

// Structured logs. Personal data and secrets are redacted by path; never log request bodies whole.
//
// Errors are logged under `err` and pass through serializeError (SEC-F04, docs/security/stage-0-check.md;
// review of slice 1.2): a database error can carry row values in its message, detail, where, hint and
// internal query (for example "Key (email)=(…) already exists"), so for a database error only its
// SQLSTATE and the names of the constraint, routine, schema, table and column are kept. Any other error
// keeps its name, message, code and stack, and its cause, serialised the same way; an error summary
// ({ name, message, code? }, logged by a few call sites) keeps its name, message and code, or only the
// code when it is a SQLSTATE. The path list below
// is still one level deep; deeper paths are left for the security fix round after Stage 1.

/** Fields of a PostgreSQL error that name a database object, never a value. */
const DATABASE_ERROR_NAMES = ['constraint', 'routine', 'schema', 'table', 'column', 'dataType'] as const;
/** How many causes deep an error is serialised. */
const MAX_CAUSE_DEPTH = 3;

type ErrorLike = Error & Record<string, unknown>;

/** An error code under a name the `code` redaction path leaves alone. */
const ERROR_CODE = /^[A-Za-z0-9_.]{1,80}$/;
/** A SQLSTATE: five upper-case letters or digits, at least one a digit (EPIPE is not one). */
const SQLSTATE = /^(?=.*[0-9])[0-9A-Z]{5}$/;

/** A PostgreSQL error as the driver raises it: a five-character SQLSTATE and a severity. */
function isDatabaseError(error: ErrorLike): boolean {
  return (
    typeof error.code === 'string' && /^[0-9A-Z]{5}$/.test(error.code) && typeof error.severity === 'string'
  );
}

/**
 * The summary some call sites log instead of the error: { name, message, code? } (`errorSummary` in
 * src/modules/access/auth-audit.ts, `dbErrorSummary` in src/platform/db.ts).
 */
function isErrorSummary(value: unknown): value is { name: string; message: string; code?: unknown } {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const summary = value as Record<string, unknown>;
  return typeof summary.name === 'string' && typeof summary.message === 'string';
}

/**
 * The `err` serializer. A database error: { type, sqlstate, constraint?, routine?, schema?, table?,
 * column?, dataType? } and nothing else (its message and stack can quote values). Any other error:
 * { type, message, code?, stack, cause? }. An error summary: { type, message, code? }, or { type,
 * sqlstate } when its code is a SQLSTATE. Any other value is described by its type only.
 */
export function serializeError(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value;
  if (!(value instanceof Error)) {
    if (!isErrorSummary(value)) return { type: typeof value };
    const { name, message, code } = value;
    if (typeof code === 'string' && SQLSTATE.test(code)) return { type: name, sqlstate: code };
    return {
      type: name,
      message,
      ...(typeof code === 'string' && ERROR_CODE.test(code) ? { errorCode: code } : {}),
    };
  }
  const error = value as ErrorLike;
  if (isDatabaseError(error)) {
    const out: Record<string, unknown> = { type: error.name, sqlstate: error.code };
    for (const field of DATABASE_ERROR_NAMES) {
      const name = error[field];
      if (typeof name === 'string') out[field] = name;
    }
    return out;
  }
  const out: Record<string, unknown> = { type: error.name, message: error.message };
  // An error code (a system error name such as ECONNREFUSED, or a DomainError message key), under a
  // name the `code` redaction path leaves alone.
  if (typeof error.code === 'string' && ERROR_CODE.test(error.code)) out.errorCode = error.code;
  out.stack = error.stack;
  if (error.cause !== undefined && depth < MAX_CAUSE_DEPTH)
    out.cause = serializeError(error.cause, depth + 1);
  return out;
}

/** The logger's options; exported so tests can build a logger with the same rules on their own stream. */
export const LOGGER_OPTIONS: pino.LoggerOptions = {
  level: process.env.LOG_LEVEL ?? 'info',
  base: { service: 'tema' },
  serializers: { err: serializeError },
  redact: {
    paths: [
      'password',
      '*.password',
      'token',
      '*.token',
      'secret',
      '*.secret',
      'code',
      '*.code',
      'email',
      '*.email',
      'phone',
      '*.phone',
      'headers.cookie',
      'headers.authorization',
    ],
    censor: '[redacted]',
  },
};

export const logger = pino(LOGGER_OPTIONS);
