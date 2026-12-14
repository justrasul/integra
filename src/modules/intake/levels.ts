import { type Executor, sql } from '@/platform/db';
import { DomainError } from '@/platform/errors';

// Intake levels and the intake settings in force (docs/plans/stage-1.md slice 1.3 "Intake levels";
// ADR 0004: until the self-hosted path exists the system accepts C1 only and says so on the form).
// - C1 is the default.
// - C2 is offered only while intake.acceptHigherLevelsManualOnly is on (off by default), and then the
//   submission is manual-only (the database derives manual_only).
// - C3 is always refused, with its catalog code; no table row can hold it (CHECK 1..2).
// - Nobody submits above their own author level.
// The settings are read the way the database's triggers read them (tema.setting over
// tema.effective_settings of the submission company, the holding's for the holding), so this module
// and tema.submissions_insert and tema.clarifying_questions_limit never disagree: no settings at all
// read as the safe defaults (C2 off, zero questions, no content locale).

export type SubmissionLevel = 1 | 2;

export interface IntakeSettings {
  /** The settings version in force for the company; null when none is stored. */
  versionId: string | null;
  maxClarifyingQuestions: number;
  acceptHigherLevelsManualOnly: boolean;
  /** languages.contentLocales; empty when the key is missing (a stored version 1 document). */
  contentLocales: string[];
}

/** The intake settings in force for a submission company (see the file comment). */
export async function readIntakeSettings(tx: Executor, companyId: string): Promise<IntakeSettings> {
  const r = await sql<{
    version_id: string;
    max_questions: unknown;
    accept_higher: unknown;
    content_locales: unknown;
  }>`
    select s.config_version_id::text as version_id,
           tema.setting(s.content, 'intake.maxClarifyingQuestions') as max_questions,
           tema.setting(s.content, 'intake.acceptHigherLevelsManualOnly') as accept_higher,
           tema.setting(s.content, 'languages.contentLocales') as content_locales
      from tema.effective_settings(case when ${companyId}::uuid = tema.holding_id() then null
                                        else ${companyId}::uuid end) s`.execute(tx);
  const row = r.rows[0];
  if (!row) {
    return {
      versionId: null,
      maxClarifyingQuestions: 0,
      acceptHigherLevelsManualOnly: false,
      contentLocales: [],
    };
  }
  const max =
    typeof row.max_questions === 'number' && Number.isInteger(row.max_questions) ? row.max_questions : 0;
  const locales = Array.isArray(row.content_locales)
    ? row.content_locales.filter((l): l is string => typeof l === 'string')
    : [];
  return {
    versionId: row.version_id,
    maxClarifyingQuestions: Math.max(0, max),
    acceptHigherLevelsManualOnly: row.accept_higher === true,
    contentLocales: locales,
  };
}

/** The levels the form offers: C1, and C2 while the switch is on and the author's level allows it. */
export function offeredLevels(opts: {
  acceptHigherLevelsManualOnly: boolean;
  ownMaxLevel: number;
}): SubmissionLevel[] {
  return opts.acceptHigherLevelsManualOnly && opts.ownMaxLevel >= 2 ? [1, 2] : [1];
}

/**
 * The level of a new submission, or the catalog code of its refusal (see the file comment):
 * errors.intake.level_c3 for C3, errors.intake.level_not_accepted for C2 while the switch is off,
 * errors.intake.level_above_own above the author's own level.
 */
export function checkLevel(
  level: unknown,
  opts: { acceptHigherLevelsManualOnly: boolean; ownMaxLevel: number },
): SubmissionLevel {
  if (level === 3) throw new DomainError('errors.intake.level_c3');
  if (level !== 1 && level !== 2) {
    throw new DomainError('errors.field.invalid_format', { field: 'confidentiality' });
  }
  if (level === 2 && !opts.acceptHigherLevelsManualOnly)
    throw new DomainError('errors.intake.level_not_accepted');
  if (level > opts.ownMaxLevel) throw new DomainError('errors.intake.level_above_own');
  return level;
}
