// Fixture for the error-code check (tests/i18n-lint.test.ts): two of these codes are not in the
// fixture catalogs.
declare class DomainError extends Error {
  constructor(code: string, values?: Record<string, string | number>);
}
declare class ConflictError extends DomainError {}

export function fail(kind: number, code: string): never {
  if (kind === 1) throw new DomainError('errors.generic');
  if (kind === 2) throw new ConflictError('errors.conflict.stale_revision');
  if (kind === 3) throw new DomainError('errors.not_in_catalog', { id: 1 });
  if (kind === 4) throw new DomainError('common.appName');
  throw new DomainError(code);
}
