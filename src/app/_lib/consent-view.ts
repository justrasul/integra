import type { DsrSummary, LiveConsents } from '@/modules/access';

// What the consent, privacy, submission and request screens show, decided from the live values only
// (tema.live_consents, tema.ai_switches(), the request row). Pure, so the rules are unit-tested
// (tests/consent-screens.test.ts) apart from the screens.

/** Where the re-acceptance screen sends the person afterwards, unless the page that sent them says otherwise. */
export const AFTER_REACCEPT = '/submit';

/** The path of the re-acceptance screen, with the page to return to. */
export function reacceptPath(next: string): string {
  return `/consent?next=${encodeURIComponent(next)}`;
}

/**
 * Whether the response period of rights requests is set: only an approved settings version counts. The
 * draft shipped with the release is "to be approved" (working rule 3), so a value in it sets no due date
 * (the database ignores it too: tema.data_subject_requests_insert) and the screens keep the "Due date not
 * set — legal input pending" notice.
 */
export function dsrResponsePeriodSet(settings: {
  status: 'approved' | 'draft';
  content: { dataSubjectRequests: { responseDays: number | null } };
}): boolean {
  return settings.status === 'approved' && settings.content.dataSubjectRequests.responseDays !== null;
}

/** The AI choice as the submission page and Privacy show it: on only while an AI consent is granted. */
export type AiReviewValue = 'on' | 'off' | 'not_chosen';

export function aiReviewValue(live: Pick<LiveConsents, 'aiProcessing'>): AiReviewValue {
  switch (live.aiProcessing) {
    case 'granted':
      return 'on';
    case 'refused':
    case 'withdrawn':
      return 'off';
    default:
      return 'not_chosen';
  }
}

/**
 * The cross-border tick exists only while the holding-wide approved settings have the foreign path on
 * (tema.ai_switches().foreign_enabled, which also stays false while the evaluation gate is closed).
 * Otherwise the screens show "Nothing is sent abroad" in its place (§H, "Cross-border tick-box").
 */
export function crossBorderTickVisible(switches: { foreignPathEnabled: boolean }): boolean {
  return switches.foreignPathEnabled === true;
}

/**
 * Why the re-acceptance screen is shown: an older wording, a withdrawal, no consent at all, or a
 * personal-data consent at the current wording without an AI choice at it.
 */
export type ReacceptReason = 'changed' | 'withdrawn' | 'none' | 'ai_choice';

export function reacceptReason(
  live: Pick<LiveConsents, 'personalData' | 'acceptedVersion' | 'textVersion'>,
): ReacceptReason {
  if (live.acceptedVersion === null) return 'none';
  if (live.acceptedVersion !== live.textVersion) return 'changed';
  return live.personalData ? 'ai_choice' : 'withdrawn';
}

/**
 * The due-date line of a request: a date, "due date not set — legal input pending" while the response
 * period is not set, "answered automatically" for a withdrawal, or nothing once a request is closed.
 */
export type DsrDue =
  | { kind: 'date'; at: Date }
  | { kind: 'not_set' }
  | { kind: 'automatic' }
  | { kind: 'closed'; at: Date | null };

export function dsrDue(request: Pick<DsrSummary, 'kind' | 'status' | 'dueAt' | 'answeredAt'>): DsrDue {
  if (request.kind === 'withdrawal') return { kind: 'automatic' };
  if (request.status !== 'open') return { kind: 'closed', at: request.answeredAt };
  return request.dueAt ? { kind: 'date', at: request.dueAt } : { kind: 'not_set' };
}
