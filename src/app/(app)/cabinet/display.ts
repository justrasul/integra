import { isSystemStageCode, TOPIC_ID_RE } from '@/modules/pipeline';
import type { AssessmentMode, AssessmentReason } from '@/platform/schema';

// Display rules of the author's cabinet (slice 1.3): codes to catalog keys. The modules return codes;
// the screens render them from the catalogs (topic.stage.*, cabinet.assessment.*, cabinet.reason.*).

/** The catalog key of a stage, or null for a stage the catalog does not name (shown by its code). */
export function stageKey(code: string): `topic.stage.${string}` | null {
  return isSystemStageCode(code) ? `topic.stage.${code}` : null;
}

export const ASSESSMENT_BADGE: Record<AssessmentMode, string> = {
  pending: 'badge-neutral',
  not_ai_assessed: 'badge-warn',
  ai: 'badge-ok',
};

export function assessmentKey(mode: AssessmentMode): `cabinet.assessment.${AssessmentMode}` {
  return `cabinet.assessment.${mode}`;
}

export function reasonKey(reason: AssessmentReason | null): `cabinet.reason.${AssessmentReason}` | null {
  return reason ? `cabinet.reason.${reason}` : null;
}

/**
 * The topic ID in a /cabinet/[publicId] path segment, or null when the segment is not one: malformed
 * percent-encoding included (decodeURIComponent throws). The page title and the page use only a
 * well-formed ID, never the raw segment (slice 1.3 review).
 */
export function topicIdFromParam(raw: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return null;
  }
  return TOPIC_ID_RE.test(decoded) ? decoded : null;
}
