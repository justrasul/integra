import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { type Actor, needsSecondFactor } from '@/modules/access';
import { currentActor } from './session';

// The <title> of a page that shows "No access" (Forbidden) to people without its permission. The
// page and its metadata take the same `allowed` test, so the tab, history and screen readers never
// announce the page's own title over a refusal.

/** Whether the page renders Forbidden: signed in, past the second-factor gate, and not allowed. */
export function showsForbidden(actor: Actor | null, allowed: (actor: Actor) => boolean): boolean {
  return actor !== null && !needsSecondFactor(actor) && !allowed(actor);
}

export async function guardedTitle(
  allowed: (actor: Actor) => boolean,
  title: () => Promise<string>,
): Promise<Metadata> {
  if (showsForbidden(await currentActor(), allowed)) {
    const t = await getTranslations('common.pages.forbidden');
    return { title: t('title') };
  }
  return { title: await title() };
}
