'use client';

import { type FormEvent, startTransition, useActionState } from 'react';

/**
 * Runs a server action from a form's submit event instead of its `action` prop. React resets an
 * uncontrolled form after every action passed as `action`, which would wipe what the person typed
 * when the server answers with a validation error; dispatching from onSubmit keeps the input.
 */
export function useFormAction<S>(
  action: (previous: S, formData: FormData) => Promise<S>,
  initial: S,
): [state: S, onSubmit: (event: FormEvent<HTMLFormElement>) => void, pending: boolean] {
  // The form states are plain objects, never promises, so Awaited<S> is S; TypeScript cannot see that
  // for a generic S, hence the casts.
  const [state, dispatch, pending] = useActionState<S, FormData>(
    action as unknown as (previous: Awaited<S>, formData: FormData) => Promise<S>,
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
