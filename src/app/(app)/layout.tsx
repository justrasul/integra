import type { ReactNode } from 'react';
import { currentActor } from '@/app/_lib/session';
import { AnnouncerProvider } from '@/components/Announcer';
import { AppHeader } from '@/components/AppHeader';
import { PublicHeader } from '@/components/PublicHeader';
import { needsSecondFactor } from '@/modules/access';

// The signed-in area. Each page checks the session itself (requirePageActor), so a signed-out visitor
// is sent to sign-in with a way back; the layout only chooses the header.
export default async function AppLayout({ children }: { children: ReactNode }) {
  const actor = await currentActor();
  return (
    <>
      {actor ? <AppHeader actor={actor} showNav={!needsSecondFactor(actor)} /> : <PublicHeader />}
      <main id="main" className="mx-auto w-full max-w-7xl flex-1 px-4 py-6">
        <AnnouncerProvider>{children}</AnnouncerProvider>
      </main>
    </>
  );
}
