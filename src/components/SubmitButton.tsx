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
  disabled = false,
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
  /** Not ready yet (for example a reject form without a reason and a comment). */
  disabled?: boolean;
}) {
  const status = useFormStatus();
  const pending = pendingProp ?? status.pending;
  return (
    <button
      type="submit"
      name={name}
      value={value}
      disabled={pending || disabled}
      aria-disabled={pending || disabled}
      data-testid={testId}
      className={`btn btn-${variant} ${className}`}
    >
      {pending ? pendingText : children}
    </button>
  );
}
