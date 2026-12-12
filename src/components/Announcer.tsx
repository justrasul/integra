'use client';

import { usePathname } from 'next/navigation';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react';

// One confirmation area per page for actions whose button disappears or changes once they succeed
// (deactivate, reactivate, revoke, approve). The live region stays mounted while the row or button
// that started the action is replaced, so the confirmation is announced, stays visible, and takes
// focus instead of leaving it on the document body.

type Announce = (message: string) => void;

const AnnounceContext = createContext<Announce>(() => {});

export function AnnouncerProvider({ children }: { children: ReactNode }) {
  const [entry, setEntry] = useState<{ message: string; at: number } | null>(null);
  const ref = useRef<HTMLParagraphElement>(null);
  const pathname = usePathname();
  const announce = useCallback<Announce>((message) => setEntry({ message, at: Date.now() }), []);

  // A confirmation belongs to the page it was given on.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the path changes
  useEffect(() => {
    setEntry(null);
  }, [pathname]);

  useEffect(() => {
    if (entry) ref.current?.focus();
  }, [entry]);

  return (
    <AnnounceContext.Provider value={announce}>
      <div role="status" className="empty:hidden" data-testid="action-announcer">
        {entry ? (
          <p
            key={entry.at}
            ref={ref}
            tabIndex={-1}
            className="notice notice-ok mb-4"
            data-testid="action-confirmation"
          >
            {entry.message}
          </p>
        ) : null}
      </div>
      {children}
    </AnnounceContext.Provider>
  );
}

/** Shows and announces a translated confirmation in the page's confirmation area. */
export function useAnnounce(): Announce {
  return useContext(AnnounceContext);
}
