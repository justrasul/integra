import { type Deployment, holdsFictionalDataOnly } from '@/platform/deployment';

// The one AI-route function (docs/plans/stage-1.md §D.2; ADR 0004, amendment of slice 1.2). Every model
// task, the LLM tasks and the sandbox tasks (speech-to-text, OCR, embedding) alike, asks this function
// before it runs, with values read at the moment of the call: tema.live_consents for the person and
// tema.ai_switches() for the switches, in the call's own transaction, never cached. The gateway that
// calls it lands in slice 1.6, the sandbox tasks in 1.8 to 1.13.
//
// Pure: no I/O, no clock, no environment, no module state. The signature has no input other than the
// live values (tests/ai-route.test.ts asserts the key set), so no caller can pass a cached decision, a
// "force" flag or a remembered consent.
//
// AI advises, a human decides: "off" never blocks the person's work. It means the task is not run and the
// topic is handled by people ("Not AI-assessed"), with the reason recorded.

/** The LLM tasks of the gateway (§D.2). */
export type LlmTask =
  | 'card_extraction'
  | 'clarifying_selection'
  | 'injection_screen'
  | 'criterion_scoring'
  | 'translation';

/** Every model task: the LLM tasks and the sandbox tasks. */
export type AiTask = LlmTask | 'stt' | 'ocr' | 'embedding';

export const LLM_TASKS = [
  'card_extraction',
  'clarifying_selection',
  'injection_screen',
  'criterion_scoring',
  'translation',
] as const satisfies readonly LlmTask[];

export const AI_TASKS = [...LLM_TASKS, 'stt', 'ocr', 'embedding'] as const satisfies readonly AiTask[];

/** Tasks that run only on the self-hosted path inside Kazakhstan: they read raw audio and original files. */
const SELF_HOSTED_ONLY: ReadonlySet<AiTask> = new Set(['stt', 'ocr', 'embedding']);

export type AiRouteOffReason =
  | 'manual_only'
  | 'no_ai_consent'
  | 'consent_withdrawn'
  | 'settings_off'
  | 'task_off'
  | 'level'
  | 'no_cross_border_consent'
  | 'eval_gate'
  | 'no_provider';

export type AiRoute =
  | { kind: 'off'; reason: AiRouteOffReason }
  | { kind: 'replay' }
  | { kind: 'self_hosted' }
  | { kind: 'foreign'; provider: 'anthropic' };

export type AiConsentState = 'granted' | 'refused' | 'none' | 'withdrawn';

export interface AiRouteInput {
  task: AiTask;
  /** Confidentiality level of the material (C1 to C3). */
  level: 1 | 2 | 3;
  /** The topic is manual-only: the person chose "without AI", or it was derived so at submission. */
  manualOnly: boolean;
  /** tema.live_consents of the person, read at the call. */
  consents: { aiProcessing: AiConsentState; crossBorderTransfer: boolean };
  /** tema.ai_switches(), read at the call; taskEnabled is the switch of this task. */
  switches: {
    aiEnabled: boolean;
    taskEnabled: boolean;
    foreignEnabled: boolean;
    machineTranslationEnabled: boolean;
  };
  /** TEMA_DEPLOYMENT. Replay (team-written or recorded cassettes) only where data is fictional: development,
   * test and demo; staging and production never (the allow-list of src/platform/deployment.ts). */
  deployment: Deployment;
  /** What exists in this process at the call: a replay cassette store, a self-hosted engine, a foreign
   * provider client, and an accepted evaluation report for this build (the eval gate). */
  available: { replay: boolean; selfHosted: boolean; foreign: boolean; evalGate: boolean };
}

const off = (reason: AiRouteOffReason): AiRoute => ({ kind: 'off', reason });

/**
 * Decides where a model task runs, or that it does not. Rules, first match wins:
 * 1. manual-only → off (`manual_only`);
 * 2. AI consent refused or none → off (`no_ai_consent`); withdrawn → off (`consent_withdrawn`). "Without
 *    AI" turns every task off, speech-to-text, OCR, embedding and translation included;
 * 3. AI switched off → off (`settings_off`);
 * 4. the task switched off → off (`task_off`); translation also needs machine translation on;
 * 5. level 3 → off (`level`); level 2 → off for every task in Stage 1 (`level`);
 * 6. speech-to-text, OCR and embedding → self-hosted when available, else off (`no_provider`);
 * 7. LLM tasks → replay when available in a fictional-data deployment (development, test, demo; the plan
 *    says "not production", and staging may hold real data too); else foreign only at level 1, with the
 *    foreign path on, a cross-border consent (else `no_cross_border_consent`), the eval gate (else
 *    `eval_gate`) and a provider (else `no_provider`); else off (`no_provider`).
 */
export function decideAiRoute(input: AiRouteInput): AiRoute {
  const { task, level, consents, switches, deployment, available } = input;
  if (input.manualOnly) return off('manual_only');
  if (consents.aiProcessing === 'withdrawn') return off('consent_withdrawn');
  if (consents.aiProcessing !== 'granted') return off('no_ai_consent');
  if (!switches.aiEnabled) return off('settings_off');
  if (!switches.taskEnabled) return off('task_off');
  if (task === 'translation' && !switches.machineTranslationEnabled) return off('task_off');
  if (level !== 1) return off('level');
  if (SELF_HOSTED_ONLY.has(task)) return available.selfHosted ? { kind: 'self_hosted' } : off('no_provider');
  if (available.replay && holdsFictionalDataOnly(deployment)) return { kind: 'replay' };
  if (!switches.foreignEnabled) return off('no_provider');
  if (!consents.crossBorderTransfer) return off('no_cross_border_consent');
  if (!available.evalGate) return off('eval_gate');
  if (!available.foreign) return off('no_provider');
  return { kind: 'foreign', provider: 'anthropic' };
}

/** The settings key segment of a task's switch in tema.ai_switches().tasks (ai.tasks.<key>.enabled). */
export const TASK_SWITCH_KEYS: Readonly<Record<AiTask, string>> = {
  card_extraction: 'cardExtraction',
  clarifying_selection: 'clarifyingSelection',
  injection_screen: 'injectionScreen',
  criterion_scoring: 'criterionScoring',
  translation: 'translation',
  stt: 'stt',
  ocr: 'ocr',
  embedding: 'embedding',
};

/** A row of tema.ai_switches(), as the driver returns it. */
export interface AiSwitchesRow {
  ai_enabled: boolean;
  foreign_enabled: boolean;
  machine_translation_enabled: boolean;
  tasks: Record<string, boolean>;
}

/** A row of tema.live_consents(user_id), as the driver returns it. */
export interface LiveConsentsRow {
  ai_processing: string;
  cross_border_transfer: boolean;
}

/** The `switches` input for one task from a tema.ai_switches() row; an unknown task key reads as off. */
export function switchesFor(task: AiTask, row: AiSwitchesRow): AiRouteInput['switches'] {
  return {
    aiEnabled: row.ai_enabled === true,
    taskEnabled: row.tasks[TASK_SWITCH_KEYS[task]] === true,
    foreignEnabled: row.foreign_enabled === true,
    machineTranslationEnabled: row.machine_translation_enabled === true,
  };
}

/** The `consents` input from a tema.live_consents row; an unknown state reads as `none`. */
export function consentsFrom(row: LiveConsentsRow): AiRouteInput['consents'] {
  const states: readonly string[] = ['granted', 'refused', 'none', 'withdrawn'];
  return {
    aiProcessing: states.includes(row.ai_processing) ? (row.ai_processing as AiConsentState) : 'none',
    crossBorderTransfer: row.cross_border_transfer === true,
  };
}
