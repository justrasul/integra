import { unstable_rethrow } from 'next/navigation';
import type { ActionState } from '@/app/_lib/action-state';

/**
 * Runs a server action from the browser. The actions answer every expected failure with an error
 * state, so a rejected call means the request never got an answer (connection lost, server gone,
 * a deployment that no longer knows the action). Without this the rejection reaches the error
 * boundary, which replaces the page and loses what the person typed; here it becomes an error state
 * of the form instead. Navigation from the action (redirect, notFound) is passed on to Next.js.
 */
export async function guardAction<S>(run: () => Promise<S>, onFailure: () => S): Promise<S> {
  try {
    return await run();
  } catch (err) {
    unstable_rethrow(err);
    return onFailure();
  }
}

/** The error state for an action that got no answer; `message` is already translated. */
export function unansweredState<S extends ActionState<unknown>>(message: string): S {
  return { status: 'error', message, at: Date.now() } as S;
}
