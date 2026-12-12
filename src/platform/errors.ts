/**
 * An expected failure that the user can understand and act on. `code` is a stable message key in the
 * `errors` i18n namespace (for example `errors.dictionary.code_taken`), never user-facing text.
 * `values` are the ICU placeholders for that message. Unexpected failures stay ordinary Errors.
 */
export class DomainError extends Error {
  constructor(
    public readonly code: string,
    public readonly values: Record<string, string | number> = {},
  ) {
    super(code);
    this.name = 'DomainError';
  }
}

/** The record changed since the caller read it (optimistic concurrency on `revision`). */
export class ConflictError extends DomainError {
  constructor(code = 'errors.conflict.stale_revision') {
    super(code);
    this.name = 'ConflictError';
  }
}

export function isDomainError(e: unknown): e is DomainError {
  return e instanceof DomainError;
}
