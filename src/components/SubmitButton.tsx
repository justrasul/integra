'use client';

import type { ReactNode } from 'react';
import { useFormStatus } from 'react-dom';

/** A submit button that shows the pending text and blocks double submission while the action runs. */
export function SubmitButton({
  children,
  pendingText,
  variant = 'primary',
  className = '',
  testId,
  name,
  value,
  pending: pendingProp,
}: {
  children: ReactNode;
  pendingText: string;
  variant?: 'primary' | 'secondary' | 'danger';
  className?: string;
  testId?: string;
  name?: string;
  value?: string;
  /** For forms that dispatch from onSubmit (useFormAction): the action's pending state. */
  pending?: boolean;
}) {
  const status = useFormStatus();
  const pending = pendingProp ?? status.pending;
  return (
    <button
      type="submit"
      name={name}
      value={value}
      disabled={pending}
      aria-disabled={pending}
      data-testid={testId}
      className={`btn btn-${variant} ${className}`}
    >
      {pending ? pendingText : children}
    </button>
  );
}
