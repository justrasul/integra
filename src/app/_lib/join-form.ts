import type { ConsentChoices } from '@/modules/access';

// The consent part of the join form. Personal data is a tick box; AI review is a choice between two
// radio buttons, "with AI" and "without AI", with neither chosen at first. A consent is recorded only
// for an explicit act: an untouched choice is null and the access module refuses it, so a person who
// did nothing is never stored as having agreed (research 03, proof of consent).

export const AI_REVIEW_FIELD = 'aiReview';
export type AiReviewChoice = 'ai' | 'no-ai';

interface FormValues {
  get(name: string): unknown;
}

export function consentsFromJoinForm(form: FormValues): ConsentChoices {
  const ai = form.get(AI_REVIEW_FIELD);
  return {
    personalData: form.get('consentPersonalData') === 'on',
    aiProcessing: ai === 'ai' ? true : ai === 'no-ai' ? false : null,
  };
}
