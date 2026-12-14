import { isSystemStageCode } from '@/modules/pipeline';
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

/** Content locales with a catalog name (content.language.*). */
const NAMED_LANGUAGES = new Set(['kk', 'ru', 'en']);

export function languageKey(
  code: string,
): 'content.language.kk' | 'content.language.ru' | 'content.language.en' | null {
  return NAMED_LANGUAGES.has(code) ? (`content.language.${code}` as 'content.language.kk') : null;
}
