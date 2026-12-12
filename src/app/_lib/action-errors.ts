import { getLocale } from 'next-intl/server';
import { isMessageKey, type MessageValues, t } from '@/modules/i18n';
import { logger } from '@/platform/logger';
import type { ActionState } from './action-state';
import { anonymiseJoinError, describeError, type ErrorDescription, type JoinStep } from './errors';

// Server-side half of the error mapping: translate the keys from describeError() in the reader's
// language. Unexpected errors are logged (never shown) and read as the generic message.

export function translateKey(locale: string, key: string, values: MessageValues = {}): string {
  return isMessageKey(key) ? t(locale, key, values) : t(locale, 'errors.generic');
}

function toState<D>(locale: string, d: ErrorDescription): ActionState<D> {
  const fields: Record<string, string> = {};
  for (const [name, m] of Object.entries(d.fields)) fields[name] = translateKey(locale, m.key, m.values);
  return { status: 'error', message: translateKey(locale, d.key, d.values), fields, at: Date.now() };
}

function describe(err: unknown, context: string): ErrorDescription {
  const d = describeError(err, isMessageKey);
  if (d) return d;
  logger.error({ err, component: 'web', context }, 'unexpected error in a server action');
  return { key: 'errors.generic', values: {}, fields: {} };
}

/** The form state for a failed action. */
export async function errorState<D = undefined>(err: unknown, context: string): Promise<ActionState<D>> {
  const locale = await getLocale();
  return toState(locale, describe(err, context));
}

/** The same for the join form, which must not reveal whether a code or an e-mail exists. */
export async function joinErrorState<D = undefined>(
  err: unknown,
  step: JoinStep,
): Promise<ActionState<D>> {
  const locale = await getLocale();
  return toState(locale, anonymiseJoinError(describe(err, `join:${step}`), step));
}

/** A success state with a translated message. */
export async function okState<D = undefined>(
  key: string,
  values: MessageValues = {},
  data?: D,
): Promise<ActionState<D>> {
  const locale = await getLocale();
  return {
    status: 'ok',
    message: translateKey(locale, key, values),
    at: Date.now(),
    ...(data === undefined ? {} : { data }),
  };
}
