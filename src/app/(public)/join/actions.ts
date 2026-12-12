'use server';

import { cookies, headers } from 'next/headers';
import { redirect, unstable_rethrow } from 'next/navigation';
import { getLocale } from 'next-intl/server';
import { joinErrorState } from '@/app/_lib/action-errors';
import type { ActionState } from '@/app/_lib/action-state';
import { JOIN_CHOICE_COOKIE } from '@/app/_lib/join-choice';
import { getAuthService } from '@/modules/access';

// Joining with an access code. Both steps go through the access module, which rate-limits per client
// address, counts failed attempts per code, creates the account and records consent in one audited
// transaction. Messages never reveal whether a code or an e-mail exists (anonymiseJoinError).

const REQUEST_ID = /^[A-Za-z0-9._:-]{1,128}$/;

async function requestContext() {
  const h = new Headers(await headers());
  const service = getAuthService();
  const id = h.get('x-request-id');
  return {
    h,
    service,
    clientAddress: service.clientAddress(h),
    requestId: id && REQUEST_ID.test(id) ? id : null,
  };
}

function field(formData: FormData, name: string): string {
  const v = formData.get(name);
  return typeof v === 'string' ? v : '';
}

/** Step 1: is the code usable? The code is kept by the form for step 2. */
export async function checkCodeAction(
  _prev: ActionState<{ code: string }>,
  formData: FormData,
): Promise<ActionState<{ code: string }>> {
  const code = field(formData, 'code').trim();
  const { service, clientAddress, requestId } = await requestContext();
  try {
    await service.checkAccessCode({ code, clientAddress, requestId });
    return { status: 'ok', at: Date.now(), data: { code } };
  } catch (err) {
    return joinErrorState(err, 'code');
  }
}

/** Step 2: create the account, record consent, sign in (the session cookie is set in this action). */
export async function joinAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { h, service, clientAddress, requestId } = await requestContext();
  if (await service.getSessionActor(h)) redirect('/home');
  const noAi = formData.get('noAi') === 'on';
  try {
    await service.redeemAccessCode({
      code: field(formData, 'code'),
      displayName: field(formData, 'displayName'),
      email: field(formData, 'email'),
      password: field(formData, 'password'),
      consents: { personalData: formData.get('consentPersonalData') === 'on', aiProcessing: !noAi },
      locale: await getLocale(),
      clientAddress,
      headers: h,
      requestId,
    });
  } catch (err) {
    unstable_rethrow(err);
    return joinErrorState(err, 'account');
  }
  // Shown once on the start page; the consent itself is recorded by the access module.
  (await cookies()).set(JOIN_CHOICE_COOKIE, noAi ? 'no-ai' : 'ai', {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 60 * 60,
  });
  redirect('/home');
}
