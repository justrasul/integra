// After joining, the start page repeats the choice the author made about AI review. The choice is
// recorded as consent by the access module; this short-lived cookie only carries it to the next page
// (the access module has no read API for consents yet).

export const JOIN_CHOICE_COOKIE = 'tema_join_choice';

export type JoinChoice = 'ai' | 'no-ai';

export function parseJoinChoice(value: string | undefined | null): JoinChoice | null {
  return value === 'ai' || value === 'no-ai' ? value : null;
}
