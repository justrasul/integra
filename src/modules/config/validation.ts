import type { z } from 'zod';
import { DomainError } from '@/platform/errors';

/** One invalid field of a form, as a message key in the `errors` namespace plus its ICU values. */
export interface FieldIssue {
  /** Dotted path of the field, for example `name.en` or `temaMeter.bands.flying`. Empty for the whole input. */
  path: string;
  code:
    | 'errors.field.required'
    | 'errors.field.too_long'
    | 'errors.field.invalid_format'
    | 'errors.field.out_of_range';
  values: Record<string, number>;
}

/** Input that does not match the schema. `code` is `errors.validation`; `issues` say which fields and why. */
export class ConfigValidationError extends DomainError {
  constructor(public readonly issues: FieldIssue[]) {
    super('errors.validation');
    this.name = 'ConfigValidationError';
  }
}

function valueAt(input: unknown, path: readonly PropertyKey[]): unknown {
  let node = input;
  for (const key of path) {
    if (typeof node !== 'object' || node === null) return undefined;
    node = (node as Record<PropertyKey, unknown>)[key];
  }
  return node;
}

function toFieldIssues(issue: z.core.$ZodIssue, input: unknown): FieldIssue[] {
  const path = issue.path.map(String).join('.');
  switch (issue.code) {
    case 'invalid_type':
      return [
        {
          path,
          code:
            valueAt(input, issue.path) === undefined
              ? 'errors.field.required'
              : 'errors.field.invalid_format',
          values: {},
        },
      ];
    case 'too_small':
      if (issue.origin === 'string' && Number(issue.minimum) <= 1) {
        return [{ path, code: 'errors.field.required', values: {} }];
      }
      return [{ path, code: 'errors.field.out_of_range', values: {} }];
    case 'too_big':
      if (issue.origin === 'string') {
        return [{ path, code: 'errors.field.too_long', values: { max: Number(issue.maximum) } }];
      }
      return [{ path, code: 'errors.field.out_of_range', values: {} }];
    case 'unrecognized_keys':
      return issue.keys.map((key) => ({
        path: path ? `${path}.${key}` : key,
        code: 'errors.field.invalid_format' as const,
        values: {},
      }));
    default:
      return [{ path, code: 'errors.field.invalid_format', values: {} }];
  }
}

/** Parses `input` with `schema`, or throws ConfigValidationError listing every invalid field. */
export function parseInput<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  throw new ConfigValidationError(result.error.issues.flatMap((issue) => toFieldIssues(issue, input)));
}
