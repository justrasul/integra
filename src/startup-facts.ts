import { spawnSync } from 'node:child_process';
import type { Logger } from 'pino';
import type { AdapterSelection, Deployment, EnvSource } from '@/platform/adapters';
import { type Executor, sql } from '@/platform/db';
import {
  enforceStartup,
  evaluateStartup,
  type PilotFacts,
  requiresPilotChecks,
  type StartupProcess,
} from '@/platform/startup-checks';

// Start-up checks for the web process (src/instrumentation.ts) and the worker (src/worker/main.ts): a
// composition root, like the worker's job handlers (docs/plans/stage-1.md §D.1). It reads the facts that
// need a module or the database and hands them to the pure checks in src/platform/startup-checks.ts.
//
// In development, test and demo it reads nothing from the database, so a development server starts
// without one. Everywhere else (staging and production) every pilot fact is read; one that cannot be read
// refuses the start.

/** The model tasks that would go to a foreign provider (the LLM tasks; §D.2 `LlmTask`). */
const FOREIGN_CAPABLE_TASKS = [
  'cardExtraction',
  'clarifyingSelection',
  'injectionScreen',
  'criterionScoring',
  'translation',
] as const;

/** `soffice --version`, or null when the suite is missing or does not answer in time. */
export function readOfficeSuiteVersion(): string | null {
  const r = spawnSync('soffice', ['--version'], { encoding: 'utf8', timeout: 20_000 });
  if (r.error || r.status !== 0) return null;
  return r.stdout.trim().split('\n')[0] ?? null;
}

/**
 * The facts of the pilot blockers. Runs without an actor as the application role: the
 * settings and switches come through the SECURITY DEFINER accessors, the consent version from the access
 * module.
 */
export async function readPilotFacts(db: Executor): Promise<PilotFacts> {
  const { ACCESS_DEFAULTS } = await import('@/modules/access');
  const { listLocales } = await import('@/modules/i18n');
  const settings = await sql<{ audio_days: unknown; dsr_days: unknown }>`
    select tema.setting(s.content, 'retention.audioDays') as audio_days,
           tema.setting(s.content, 'dataSubjectRequests.responseDays') as dsr_days
      from tema.effective_settings(null) s`.execute(db);
  const switches = await sql<{ foreign_enabled: boolean; tasks: Record<string, boolean> }>`
    select foreign_enabled, tasks from tema.ai_switches()`.execute(db);
  const s = settings.rows[0];
  const w = switches.rows[0];
  if (!w) throw new Error('tema.ai_switches() returned no row');
  const days = (v: unknown) => (typeof v === 'number' ? v : null);
  const version = ACCESS_DEFAULTS.consentTextVersion;
  return {
    consentTextVersion: version,
    // Every consent version so far is a draft that waits for the lawyers' wording (`consent.legalDraft`).
    consentTextIsDraft: version.startsWith('draft-'),
    // The per-locale "human-reviewed" mark arrives with consent v3 (slice 1.2); until then no offered
    // locale is marked, so every one counts as unreviewed.
    unreviewedConsentLocales: listLocales()
      .filter((l) => l.status !== 'pseudo')
      .map((l) => l.tag),
    retentionAudioDays: days(s?.audio_days),
    dsrResponseDays: days(s?.dsr_days),
    foreignPathEnabled: w.foreign_enabled,
    // No eval report can be accepted before slice 1.7 builds the gate, so every enabled task that would
    // go abroad is without one.
    foreignTasksWithoutEvalGate: FOREIGN_CAPABLE_TASKS.filter((t) => w.tasks[t] === true),
  };
}

export interface StartupCheckOptions {
  process: StartupProcess;
  deployment: Deployment;
  log: Pick<Logger, 'warn' | 'fatal'>;
  /** The application role's database; read only outside development, test and demo. */
  db: () => Executor;
  env?: EnvSource;
  /** For tests: replaces `soffice --version`. */
  officeSuiteVersion?: () => string | null;
}

/**
 * Evaluates every start-up check for this process and returns the adapter selection; throws
 * StartupRefusedError (after one fatal log line) when anything refuses.
 */
export async function runStartupChecks(o: StartupCheckOptions): Promise<Partial<AdapterSelection>> {
  const env = o.env ?? process.env;
  // Only the worker converts office files, and only through a runner that uses a real suite: the local
  // process runner uses this machine's; the spool runner's sandbox image reports its own from slice 1.9,
  // so until then its version is unknown.
  let officeSuiteVersion: string | null | undefined;
  if (o.process === 'worker') {
    const sandbox = env.SANDBOX_ADAPTER?.trim();
    if (sandbox === 'process') officeSuiteVersion = (o.officeSuiteVersion ?? readOfficeSuiteVersion)();
    else if (sandbox === 'spool') officeSuiteVersion = null;
  }
  let pilot: PilotFacts | null | undefined;
  if (requiresPilotChecks(o.deployment)) {
    try {
      pilot = await readPilotFacts(o.db());
    } catch (error) {
      // The reason only (a connection or permission error); the refusal follows as the fatal line.
      const reason = error instanceof Error ? error.message : String(error);
      o.log.warn({ check: 'pilot_facts_unavailable' }, `could not read the pilot facts: ${reason}`);
      pilot = null;
    }
  }
  return enforceStartup(
    evaluateStartup({ process: o.process, deployment: o.deployment, env, officeSuiteVersion, pilot }),
    o.log,
  );
}
