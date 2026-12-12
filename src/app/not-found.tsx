import { NotFoundCard } from '@/components/NotFoundCard';

// Unknown paths outside any layout that has a <main>; inside the signed-in area see (app)/not-found.tsx.
export default function NotFound() {
  return (
    <main id="main" className="mx-auto w-full max-w-7xl flex-1 px-4 py-6">
      <NotFoundCard />
    </main>
  );
}
