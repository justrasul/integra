'use client';

import type { KeyboardEvent, ReactNode, SyntheticEvent } from 'react';

/**
 * A <details> menu (works without JavaScript) that also closes once a choice is submitted and on
 * Escape, returning focus to its toggle. Without this the menu stays open after the page refreshes.
 */
export function Disclosure({ className, children }: { className?: string; children: ReactNode }) {
  function close(event: SyntheticEvent<HTMLDetailsElement>) {
    event.currentTarget.open = false;
  }
  function onKeyDown(event: KeyboardEvent<HTMLDetailsElement>) {
    if (event.key !== 'Escape' || !event.currentTarget.open) return;
    close(event);
    event.currentTarget.querySelector('summary')?.focus();
  }
  return (
    <details className={className} onSubmit={close} onKeyDown={onKeyDown}>
      {children}
    </details>
  );
}
