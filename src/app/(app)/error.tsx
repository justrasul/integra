'use client';

import { ErrorCard } from '@/components/ErrorCard';

// Unexpected failures of a signed-in page render inside the layout's <main>, under the header and
// navigation, instead of replacing the whole shell.
export default function AppErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  return <ErrorCard error={error} retry={retry} />;
}
