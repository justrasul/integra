'use client';

import { type FocusEvent, type KeyboardEvent, type ReactNode, useEffect, useRef } from 'react';

/**
 * A <details> menu (works without JavaScript) that also closes
 * - once a choice is submitted, returning focus to its toggle (the chosen button is hidden with the
 *   menu, and focus would otherwise fall to the document body);
 * - on Escape, returning focus to its toggle;
 * - when focus moves to something outside it (Tab, Shift+Tab), so an open panel never covers the
 *   control that has focus;
 * - on a pointer press outside it.
 * Without this the menu stays open after the page refreshes.
 */
export function Disclosure({ className, children }: { className?: string; children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    function onPointerDown(event: PointerEvent) {
      const details = ref.current;
      if (details?.open && event.target instanceof Node && !details.contains(event.target)) {
        details.open = false;
      }
    }
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, []);

  function closeToToggle(details: HTMLDetailsElement) {
    details.open = false;
    details.querySelector('summary')?.focus();
  }
  function onKeyDown(event: KeyboardEvent<HTMLDetailsElement>) {
    if (event.key !== 'Escape' || !event.currentTarget.open) return;
    closeToToggle(event.currentTarget);
  }
  function onBlur(event: FocusEvent<HTMLDetailsElement>) {
    // Focus going nowhere (Safari does not focus a clicked button) is left to the pointer handler,
    // or a click on a menu item would close the menu before the click lands.
    const next = event.relatedTarget;
    if (next instanceof Node && !event.currentTarget.contains(next)) event.currentTarget.open = false;
  }
  return (
    <details
      ref={ref}
      className={className}
      onSubmit={(event) => closeToToggle(event.currentTarget)}
      onKeyDown={onKeyDown}
      onBlur={onBlur}
    >
      {children}
    </details>
  );
}
