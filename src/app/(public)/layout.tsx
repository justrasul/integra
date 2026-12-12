import type { ReactNode } from 'react';
import { PublicHeader } from '@/components/PublicHeader';

export default function PublicLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <PublicHeader />
      <main id="main" className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:py-10">
        {children}
      </main>
    </>
  );
}
