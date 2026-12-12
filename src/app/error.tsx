'use client';

import { ErrorCard } from '@/components/ErrorCard';

// Unexpected failures outside the signed-in area (sign-in, join). Inside it, (app)/error.tsx keeps
// the header and navigation.
export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <main id="main" className="mx-auto w-full max-w-7xl flex-1 px-4 py-6">
      <ErrorCard error={error} retry={retry} />
    </main>
  );
}
