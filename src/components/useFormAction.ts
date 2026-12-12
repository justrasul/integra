'use client';

import { useTranslations } from 'next-intl';
import { type FormEvent, startTransition, useActionState } from 'react';
import type { ActionState } from '@/app/_lib/action-state';
import { useAnnounce } from './Announcer';
import { guardAction, unansweredState } from './action-guard';

type ServerAction<S> = (previous: S, formData: FormData) => Promise<S>;

export interface ActionOptions<S> {
  /** Show and announce the success message in the page's confirmation area (useAnnounce). */
  announce?: boolean;
  /** Called with every successful answer, before the state is updated. */
  onOk?: (state: S) => void;
}

/**
 * The server action as useActionState runs it: a call that gets no answer becomes an error state
 * (errors.action_failed) instead of an exception for the error boundary, and a success can be
 * confirmed in the page's confirmation area, which outlives the button that started the action.
 */
function useGuarded<S extends ActionState<unknown>>(action: ServerAction<S>, options: ActionOptions<S>) {
  const t = useTranslations('errors');
  const announce = useAnnounce();
  return async (previous: S, formData: FormData): Promise<S> => {
    const next = await guardAction(
      () => action(previous, formData),
      () => unansweredState<S>(t('action_failed')),
    );
    if (next.status === 'ok') {
      options.onOk?.(next);
      if (options.announce && next.message) announce(next.message);
    }
    return next;
  };
}

/**
 * Runs a server action from a form's submit event instead of its `action` prop. React resets an
 * uncontrolled form after every action passed as `action`, which would wipe what the person typed
 * when the server answers with a validation error; dispatching from onSubmit keeps the input.
 */
export function useFormAction<S extends ActionState<unknown>>(
  action: ServerAction<S>,
  initial: S,
  options: ActionOptions<S> = {},
): [state: S, onSubmit: (event: FormEvent<HTMLFormElement>) => void, pending: boolean] {
  const guarded = useGuarded(action, options);
  // The form states are plain objects, never promises, so Awaited<S> is S; TypeScript cannot see that
  // for a generic S, hence the casts.
  const [state, dispatch, pending] = useActionState<S, FormData>(
    guarded as unknown as (previous: Awaited<S>, formData: FormData) => Promise<S>,
    initial as Awaited<S>,
  );
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const formData = new FormData(event.currentTarget, submitter ?? null);
    startTransition(() => dispatch(formData));
  }
  return [state as S, onSubmit, pending];
}

/**
 * For one-button forms passed as `action` (deactivate, revoke, approve): the same guard, and the
 * success message in the page's confirmation area by default, because the button usually disappears.
 */
export function useButtonAction<S extends ActionState<unknown>>(
  action: ServerAction<S>,
  initial: S,
  options: ActionOptions<S> = { announce: true },
): [state: S, dispatch: (formData: FormData) => void, pending: boolean] {
  const guarded = useGuarded(action, options);
  const [state, dispatch, pending] = useActionState<S, FormData>(
    guarded as unknown as (previous: Awaited<S>, formData: FormData) => Promise<S>,
    initial as Awaited<S>,
  );
  return [state as S, dispatch, pending];
}
