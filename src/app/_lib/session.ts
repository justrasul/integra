import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { cache } from 'react';
import { type Actor, getAuthService, isAccessDeniedError, needsSecondFactor } from '@/modules/access';

// Server-side gates for pages and actions (no middleware): every page and every server action asks
// the access module who is signed in, and every service call authorises again in the data layer.

/** The signed-in actor of this request, or null; computed once per render. */
export const currentActor = cache(async (): Promise<Actor | null> => {
  return getAuthService().getSessionActor(new Headers(await headers()));
});

function signInPath(next: string): string {
  return `/sign-in?next=${encodeURIComponent(next)}`;
}

/**
 * For pages of the signed-in area: signed out → sign-in (then back here); a staff member without a
 * second factor → the security page, which is the only page they may use.
 */
export async function requirePageActor(path: string): Promise<Actor> {
  const actor = await currentActor();
  if (!actor) redirect(signInPath(path));
  if (needsSecondFactor(actor)) redirect('/account/security');
  return actor;
}

/** For the security page: signed in is enough. */
export async function requireSignedInPage(path: string): Promise<Actor> {
  const actor = await currentActor();
  if (!actor) redirect(signInPath(path));
  return actor;
}

/**
 * For server actions: the access module's own check (signed in, staff with a second factor).
 * Throws AccessDeniedError, which the action turns into a message.
 */
export async function actionActor(): Promise<Actor> {
  return getAuthService().requireActor(new Headers(await headers()));
}

/** For the second-factor setup only: signed in, second factor not required yet. */
export async function signedInActionActor(): Promise<Actor> {
  return getAuthService().requireSignedIn(new Headers(await headers()));
}

export { isAccessDeniedError };
