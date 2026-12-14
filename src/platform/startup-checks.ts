import type { Logger } from 'pino';
import {
  type AdapterProblem,
  type AdapterSelection,
  type Deployment,
  describeAdapterProblem,
  type EnvSource,
  readAdapters,
} from './adapters';
import { holdsFictionalDataOnly } from './deployment';

// Start-up refusals (docs/plans/stage-1.md §D.2). The web process (src/instrumentation.ts) and the worker
// (src/worker/main.ts) evaluate these before they serve or run anything, and stop with one fatal log line
// when any refusal holds. This file is pure: the facts that need a module or the database (consent text,
// settings, AI switches, the office suite's version) are read by the composition root
// (src/startup-facts.ts) and passed in, so nothing under src/platform imports a module (§D.1).
//
// Every deployment:
//   - the adapter rules of src/platform/adapters.ts (unknown adapter, a double outside development, test
//     and demo, a missing adapter in staging or production, the unisolated sandbox outside development).
// Every deployment that may hold real data, which is every one except development, test and demo (the
// allow-list of src/platform/deployment.ts; staging included, because it may hold a copy of real data).
// These are the pilot blockers:
//   - OBJECT_STORE_IN_COUNTRY is not `attested`;
//   - the office suite the sandbox converts with is below OFFICE_SUITE_FLOOR, or its version is unknown
//     (in development, test and demo this is a logged warning: the build container has an older suite
//     and converts only generated fictional fixtures);
//   - the consent text version of this build is not the one the database accepts
//     (tema.current_consent_text_version(): every consent would be refused);
//   - the consent text is a draft: it still holds a placeholder in square brackets for the lawyers;
//   - the lawyers have not approved the English consent and AI-notice wording;
//   - the consent or AI-notice text of an offered locale is not marked human_reviewed (slice 1.2: the
//     review records of the consent version file);
//   - retention.audioDays or dataSubjectRequests.responseDays is not set in approved settings (the
//     draft shipped with the release does not count);
//   - the foreign path is on while a task routed to a foreign provider has no accepted eval report for
//     this build (§G.5);
//   - any of these facts could not be read.
// Approval needs no separate check: the AI switches come from tema.ai_switches(), which reads only
// approved, holding-wide versions.

/**
 * Patched floor of the office suite in the sandbox image: 26.8.3 on 2026-12-12 (research 11 §5). Re-read
 * the vendor's advisories at every sandbox image rebuild.
 */
export const OFFICE_SUITE_FLOOR = '26.8.3';

export type StartupProcess = 'web' | 'worker';

/** Facts read by the composition root for a start outside development, test and demo. */
export interface PilotFacts {
  /** The consent text version this build shows and records (ACCESS_DEFAULTS.consentTextVersion). */
  consentTextVersion: string;
  /**
   * The version the database accepts (tema.current_consent_text_version()); null if none is registered.
   * A difference means every consent is refused (TC001): the build and the migrations are out of step.
   */
  databaseConsentTextVersion: string | null;
  /** The consent text still holds a placeholder that waits for the lawyers' wording. */
  consentTextIsDraft: boolean;
  /** The lawyers approved the English consent and AI-notice wording (the version file's legal review). */
  consentWordingApproved: boolean;
  /** Offered locales whose consent and AI-notice text is not marked human-reviewed. */
  unreviewedConsentLocales: readonly string[];
  retentionAudioDays: number | null;
  dsrResponseDays: number | null;
  foreignPathEnabled: boolean;
  /** Model tasks that would go to a foreign provider and have no accepted eval report for this build. */
  foreignTasksWithoutEvalGate: readonly string[];
  /**
   * The database's server encoding (current_setting('server_encoding')). Anything but UTF8 refuses: a
   * SQL_ASCII database stores bytes, so length limits count bytes and text is not checked (slice 1.3
   * review). Migration 20261214200000 refuses the same database before it gets any table.
   */
  databaseEncoding: string;
}

export interface StartupInput {
  process: StartupProcess;
  deployment: Deployment;
  /** Adapter variables and OBJECT_STORE_IN_COUNTRY; process.env by default. */
  env?: EnvSource;
  /**
   * Output of `soffice --version` for the suite this process converts with: null when it could not be
   * read, undefined when this process converts nothing.
   */
  officeSuiteVersion?: string | null;
  /** Outside development, test and demo. null or undefined: the facts could not be read, which refuses. */
  pilot?: PilotFacts | null;
}

export type StartupCode =
  | AdapterProblem['code']
  | 'object_store_not_attested'
  | 'office_suite_below_floor'
  | 'office_suite_unknown'
  | 'consent_version_mismatch'
  | 'consent_text_draft'
  | 'consent_wording_unapproved'
  | 'consent_text_unreviewed'
  | 'retention_audio_days_unset'
  | 'dsr_response_days_unset'
  | 'foreign_path_without_eval_gate'
  | 'database_not_utf8'
  | 'pilot_facts_unavailable';

export interface StartupFinding {
  level: 'refuse' | 'warn';
  code: StartupCode;
  message: string;
}

export interface StartupResult {
  findings: StartupFinding[];
  /** The adapters this process may construct (ports with a refused variable are absent). */
  adapters: Partial<AdapterSelection>;
}

/** The first dotted version number in a line such as "LibreOffice 24.2.7.2 420(Build:2)". */
export function parseOfficeSuiteVersion(output: string): number[] | null {
  const m = /(\d+(?:\.\d+)+)/.exec(output);
  return m?.[1] ? m[1].split('.').map((n) => Number.parseInt(n, 10)) : null;
}

/** Component-wise comparison; missing components count as 0. */
export function compareVersions(a: readonly number[], b: readonly number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d !== 0) return d < 0 ? -1 : 1;
  }
  return 0;
}

/** True for every deployment that may hold real data: all but development, test and demo. */
export function requiresPilotChecks(deployment: Deployment): boolean {
  return !holdsFictionalDataOnly(deployment);
}

export function evaluateStartup(input: StartupInput): StartupResult {
  const source = input.env ?? process.env;
  const realData = requiresPilotChecks(input.deployment);
  const findings: StartupFinding[] = [];
  const refuse = (code: StartupCode, message: string) => findings.push({ level: 'refuse', code, message });

  const { selection, problems } = readAdapters(input.deployment, source);
  for (const p of problems) refuse(p.code, describeAdapterProblem(p));

  if (realData && source.OBJECT_STORE_IN_COUNTRY?.trim() !== 'attested') {
    refuse(
      'object_store_not_attested',
      'OBJECT_STORE_IN_COUNTRY must be "attested": the object store holding originals and audio must be in Kazakhstan',
    );
  }

  if (input.officeSuiteVersion !== undefined) {
    const level = realData ? 'refuse' : 'warn';
    const parsed =
      input.officeSuiteVersion === null ? null : parseOfficeSuiteVersion(input.officeSuiteVersion);
    const floor = parseOfficeSuiteVersion(OFFICE_SUITE_FLOOR) ?? [];
    if (parsed === null) {
      findings.push({
        level,
        code: 'office_suite_unknown',
        message: `the office suite's version could not be read; the floor is ${OFFICE_SUITE_FLOOR}`,
      });
    } else if (compareVersions(parsed, floor) < 0) {
      findings.push({
        level,
        code: 'office_suite_below_floor',
        message: `office suite ${parsed.join('.')} is below the patched floor ${OFFICE_SUITE_FLOOR}${
          realData ? '' : '; convert only generated fictional fixtures here'
        }`,
      });
    }
  }

  if (realData) {
    const p = input.pilot;
    if (!p) {
      refuse('pilot_facts_unavailable', 'the consent text, settings and AI switches could not be read');
    } else {
      if (p.databaseConsentTextVersion !== p.consentTextVersion) {
        refuse(
          'consent_version_mismatch',
          `this build records consent text ${p.consentTextVersion}, the database accepts ${
            p.databaseConsentTextVersion ?? 'none'
          }: apply the migrations of this build`,
        );
      }
      if (p.consentTextIsDraft) {
        refuse(
          'consent_text_draft',
          `consent text ${p.consentTextVersion} is a draft: it still holds placeholders for the lawyers' wording`,
        );
      }
      if (!p.consentWordingApproved) {
        refuse(
          'consent_wording_unapproved',
          `the lawyers have not approved the wording of consent text ${p.consentTextVersion}`,
        );
      }
      if (p.unreviewedConsentLocales.length > 0) {
        refuse(
          'consent_text_unreviewed',
          `the consent and AI-notice text is not marked human-reviewed for: ${p.unreviewedConsentLocales.join(', ')}`,
        );
      }
      if (p.retentionAudioDays === null) {
        refuse('retention_audio_days_unset', 'retention.audioDays is not set in approved settings');
      }
      if (p.dsrResponseDays === null) {
        refuse('dsr_response_days_unset', 'dataSubjectRequests.responseDays is not set in approved settings');
      }
      if (p.databaseEncoding !== 'UTF8') {
        refuse(
          'database_not_utf8',
          `the database encoding is ${p.databaseEncoding}, not UTF8: recreate it as UTF8`,
        );
      }
      if (p.foreignPathEnabled && p.foreignTasksWithoutEvalGate.length > 0) {
        refuse(
          'foreign_path_without_eval_gate',
          `the foreign path is on, and no accepted eval report matches this build for: ${p.foreignTasksWithoutEvalGate.join(', ')}`,
        );
      }
    }
  }
  return { findings, adapters: selection };
}

export class StartupRefusedError extends Error {
  readonly findings: readonly StartupFinding[];
  constructor(findings: readonly StartupFinding[]) {
    super(`start-up refused: ${findings.map((f) => f.code).join(', ')}`);
    this.name = 'StartupRefusedError';
    this.findings = findings;
  }
}

/**
 * Logs every warning, then throws StartupRefusedError when anything refuses, after one fatal line that
 * lists each refusal. Returns the adapter selection when nothing refuses.
 */
export function enforceStartup(
  result: StartupResult,
  log: Pick<Logger, 'warn' | 'fatal'>,
): Partial<AdapterSelection> {
  for (const f of result.findings.filter((x) => x.level === 'warn')) log.warn({ check: f.code }, f.message);
  const refusals = result.findings.filter((f) => f.level === 'refuse');
  if (refusals.length > 0) {
    log.fatal(
      { checks: refusals.map((f) => f.code) },
      `start-up refused: ${refusals.map((f) => `${f.code} (${f.message})`).join('; ')}`,
    );
    throw new StartupRefusedError(refusals);
  }
  return result.adapters;
}
