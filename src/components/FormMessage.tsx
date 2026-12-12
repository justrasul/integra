'use client';

import { useEffect, useRef } from 'react';
import type { ActionState } from '@/app/_lib/action-state';

/**
 * The form-level answer of a server action. Errors are announced (role=alert) and take focus, so a
 * screen-reader user and a keyboard user both learn what happened; success is a polite status.
 */
export function FormMessage({ state, testId }: { state: ActionState<unknown>; testId?: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (state.status === 'error' && state.at) ref.current?.focus();
  }, [state.status, state.at]);
  if (state.status === 'idle' || !state.message) return null;
  const error = state.status === 'error';
  return (
    <p
      ref={ref}
      tabIndex={-1}
      role={error ? 'alert' : 'status'}
      data-testid={testId}
      data-status={state.status}
      className={`notice ${error ? 'notice-bad' : 'notice-ok'}`}
    >
      {state.message}
    </p>
  );
}

/** The message of one field, linked to its control by id (aria-describedby). */
export function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return (
    <p id={id} className="field-error">
      {message}
    </p>
  );
}
