'use server';

import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { getAuthService, setUserLocale } from '@/modules/access';
import { isSupportedLocale, LOCALE_COOKIE, localeCookieOptions } from '@/modules/i18n';
import { db } from '@/platform/db';
import { logger } from '@/platform/logger';

// Server actions of the page shell: the language switcher and signing out.

/**
 * Switches the interface language: the cookie for everyone (it is the only source before sign-in),
 * and the stored preference of a signed-in person (audited as user.locale_changed). Setting a cookie
 * in an action re-renders the current page in the new language.
 */
export async function setLocaleAction(formData: FormData): Promise<void> {
  const tag = formData.get('locale');
  if (!isSupportedLocale(tag)) return;
  (await cookies()).set(LOCALE_COOKIE, tag, localeCookieOptions());
  const service = getAuthService();
  const actor = await service.getSessionActor(new Headers(await headers()));
  if (actor) await setUserLocale(db(), actor, tag);
}

/** Ends the session (the authentication library clears its cookies in this action) and goes to sign-in. */
export async function signOutAction(): Promise<void> {
  try {
    await getAuthService().signOut(new Headers(await headers()));
  } catch (err) {
    // Already signed out, or the session was revoked: the result for the person is the same.
    logger.warn({ err, component: 'web' }, 'sign-out failed');
  }
  redirect('/sign-in?signedOut=1');
}
