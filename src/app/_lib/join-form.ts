import type { ConsentChoices } from '@/modules/access';

// The consent part of the join form. Personal data is a tick box; AI review is a choice between two
// radio buttons, "with AI" and "without AI", with neither chosen at first. A consent is recorded only
// for an explicit act: an untouched choice is null and the access module refuses it, so a person who
// did nothing is never stored as having agreed (research 03, proof of consent).

// The control names are shared with the re-acceptance screen (ConsentFields, consent-form.ts). This file
// imports types only, so client components may import it.

export const AI_REVIEW_FIELD = 'aiReview';
export const PERSONAL_DATA_FIELD = 'consentPersonalData';
export const CROSS_BORDER_FIELD = 'consentCrossBorder';
export type AiReviewChoice = 'ai' | 'no-ai';

interface FormValues {
  get(name: string): unknown;
}

export function consentsFromJoinForm(form: FormValues): ConsentChoices {
  const ai = form.get(AI_REVIEW_FIELD);
  return {
    personalData: form.get(PERSONAL_DATA_FIELD) === 'on',
    aiProcessing: ai === 'ai' ? true : ai === 'no-ai' ? false : null,
  };
}
