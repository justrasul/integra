import { readFileSync } from 'node:fs';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { AI_TASK_CODES } from '../src/modules/config';
import {
  AI_TASKS,
  type AiConsentState,
  type AiRoute,
  type AiRouteInput,
  type AiTask,
  consentsFrom,
  decideAiRoute,
  LLM_TASKS,
  switchesFor,
  TASK_SWITCH_KEYS,
} from '../src/modules/llm';
import { DEPLOYMENTS, type Deployment } from '../src/platform/deployment';

// The one AI-route function (docs/plans/stage-1.md §D.2, slice 1.2 "Tests — run here / Unit"; ADR 0004,
// amendment of slice 1.2). A full table over task × level × AI consent × cross-border consent × switches ×
// manual-only × deployment × availability (eval gate included): 491 520 inputs, each compared with the
// rules as the plan writes them, then the plan's guarantees asserted over the whole table. The oracle
// repeats the plan's rule order, so the table alone would not catch an order the plan itself got wrong;
// the invariants after it hold whatever the order (review of slice 1.2): every reason is sound, closing a
// gate never opens a route, and a task's route ignores the inputs that do not concern it. Pure, no
// database.

const LEVELS = [1, 2, 3] as const;
const CONSENTS: readonly AiConsentState[] = ['granted', 'refused', 'none', 'withdrawn'];
const BOOLS = [false, true] as const;
const SELF_HOSTED_TASKS: readonly AiTask[] = ['stt', 'ocr', 'embedding'];

function* allInputs(): Generator<AiRouteInput> {
  for (const task of AI_TASKS)
    for (const level of LEVELS)
      for (const aiProcessing of CONSENTS)
        for (const crossBorderTransfer of BOOLS)
          for (const aiEnabled of BOOLS)
            for (const taskEnabled of BOOLS)
              for (const foreignEnabled of BOOLS)
                for (const machineTranslationEnabled of BOOLS)
                  for (const manualOnly of BOOLS)
                    for (const deployment of DEPLOYMENTS)
                      for (const replay of BOOLS)
                        for (const selfHosted of BOOLS)
                          for (const foreign of BOOLS)
                            for (const evalGate of BOOLS)
                              yield {
                                task,
                                level,
                                manualOnly,
                                consents: { aiProcessing, crossBorderTransfer },
                                switches: {
                                  aiEnabled,
                                  taskEnabled,
                                  foreignEnabled,
                                  machineTranslationEnabled,
                                },
                                deployment,
                                available: { replay, selfHosted, foreign, evalGate },
                              };
}

/** The plan's rules (§D.2, "The rules are checked in this order"), written out as the table's oracle. */
function expected(i: AiRouteInput): AiRoute {
  const off = (reason: Extract<AiRoute, { kind: 'off' }>['reason']): AiRoute => ({ kind: 'off', reason });
  // 1. Manual-only is sticky.
  if (i.manualOnly) return off('manual_only');
  // 2. The live AI choice.
  if (i.consents.aiProcessing === 'withdrawn') return off('consent_withdrawn');
  if (i.consents.aiProcessing === 'refused' || i.consents.aiProcessing === 'none')
    return off('no_ai_consent');
  // 3. AI holding-wide.
  if (!i.switches.aiEnabled) return off('settings_off');
  // 4. The task's own switch; translation also needs machine translation.
  if (!i.switches.taskEnabled) return off('task_off');
  if (i.task === 'translation' && !i.switches.machineTranslationEnabled) return off('task_off');
  // 5. C2 and C3: no model task in Stage 1.
  if (i.level === 2 || i.level === 3) return off('level');
  // 6. Raw audio and original files stay on the self-hosted path in Kazakhstan.
  if (SELF_HOSTED_TASKS.includes(i.task))
    return i.available.selfHosted ? { kind: 'self_hosted' } : off('no_provider');
  // 7. LLM tasks: replay on fictional data only; else the foreign path with every gate; else off.
  const fictional = i.deployment === 'development' || i.deployment === 'test' || i.deployment === 'demo';
  if (i.available.replay && fictional) return { kind: 'replay' };
  if (!i.switches.foreignEnabled) return off('no_provider');
  if (!i.consents.crossBorderTransfer) return off('no_cross_border_consent');
  if (!i.available.evalGate) return off('eval_gate');
  if (!i.available.foreign) return off('no_provider');
  return { kind: 'foreign', provider: 'anthropic' };
}

const BASE: AiRouteInput = {
  task: 'card_extraction',
  level: 1,
  manualOnly: false,
  consents: { aiProcessing: 'granted', crossBorderTransfer: true },
  switches: { aiEnabled: true, taskEnabled: true, foreignEnabled: true, machineTranslationEnabled: true },
  deployment: 'production',
  available: { replay: false, selfHosted: true, foreign: true, evalGate: true },
};

function input(patch: {
  task?: AiTask;
  level?: 1 | 2 | 3;
  manualOnly?: boolean;
  consents?: Partial<AiRouteInput['consents']>;
  switches?: Partial<AiRouteInput['switches']>;
  deployment?: Deployment;
  available?: Partial<AiRouteInput['available']>;
}): AiRouteInput {
  return {
    ...BASE,
    ...patch,
    consents: { ...BASE.consents, ...patch.consents },
    switches: { ...BASE.switches, ...patch.switches },
    available: { ...BASE.available, ...patch.available },
  };
}

describe('decideAiRoute: the full table', () => {
  const table: Array<{ i: AiRouteInput; r: AiRoute }> = [];
  for (const i of allInputs()) table.push({ i, r: decideAiRoute(i) });

  it('covers every combination of the eight dimensions', () => {
    expect(table.length).toBe(AI_TASKS.length * 3 * 4 * 2 * 2 ** 4 * 2 * DEPLOYMENTS.length * 2 ** 4);
    expect(table.length).toBe(491_520);
  });

  it('matches the rules of the plan for every input', () => {
    const mismatches = table.filter(({ i, r }) => JSON.stringify(r) !== JSON.stringify(expected(i)));
    expect(mismatches.slice(0, 5)).toEqual([]);
  });

  it('turns every task off without AI: speech-to-text, OCR, embedding and translation included', () => {
    for (const task of AI_TASKS) {
      for (const aiProcessing of ['refused', 'none', 'withdrawn'] as const) {
        const rows = table.filter((x) => x.i.task === task && x.i.consents.aiProcessing === aiProcessing);
        expect(rows.length).toBeGreaterThan(0);
        expect(rows.every((x) => x.r.kind === 'off')).toBe(true);
      }
      const manual = table.filter((x) => x.i.task === task && x.i.manualOnly);
      expect(manual.every((x) => x.r.kind === 'off' && x.r.reason === 'manual_only')).toBe(true);
    }
  });

  it('runs nothing with AI off, the task off, translation without machine translation, or above C1', () => {
    for (const { i, r } of table) {
      const blocked =
        !i.switches.aiEnabled ||
        !i.switches.taskEnabled ||
        (i.task === 'translation' && !i.switches.machineTranslationEnabled) ||
        i.level !== 1;
      if (blocked) expect(r.kind).toBe('off');
    }
  });

  it('keeps speech-to-text, OCR and embedding in Kazakhstan: self-hosted or off, never foreign or replay', () => {
    const rows = table.filter((x) => SELF_HOSTED_TASKS.includes(x.i.task));
    expect(rows.every((x) => x.r.kind === 'off' || x.r.kind === 'self_hosted')).toBe(true);
    expect(rows.some((x) => x.r.kind === 'self_hosted')).toBe(true);
    const llm = table.filter((x) => (LLM_TASKS as readonly AiTask[]).includes(x.i.task));
    expect(llm.some((x) => x.r.kind === 'self_hosted')).toBe(false);
  });

  it('goes abroad only with every gate open: level 1, foreign path, cross-border consent, eval gate, provider', () => {
    const foreign = table.filter((x) => x.r.kind === 'foreign');
    expect(foreign.length).toBeGreaterThan(0);
    for (const { i } of foreign) {
      expect(i).toMatchObject({
        level: 1,
        manualOnly: false,
        consents: { aiProcessing: 'granted', crossBorderTransfer: true },
        switches: { aiEnabled: true, taskEnabled: true, foreignEnabled: true },
        available: { foreign: true, evalGate: true },
      });
      expect(LLM_TASKS as readonly AiTask[]).toContain(i.task);
    }
  });

  it('replays only where data is fictional: never in staging or production', () => {
    const replay = table.filter((x) => x.r.kind === 'replay');
    expect(replay.length).toBeGreaterThan(0);
    expect(replay.every((x) => ['development', 'test', 'demo'].includes(x.i.deployment))).toBe(true);
    expect(replay.every((x) => x.i.available.replay)).toBe(true);
    for (const deployment of ['staging', 'production'] as const) {
      expect(table.some((x) => x.i.deployment === deployment && x.r.kind === 'replay')).toBe(false);
    }
  });

  it('reaches every outcome and every reason somewhere in the table', () => {
    const outcomes = new Set(table.map(({ r }) => (r.kind === 'off' ? `off:${r.reason}` : r.kind)));
    expect([...outcomes].sort()).toEqual(
      [
        'foreign',
        'off:consent_withdrawn',
        'off:eval_gate',
        'off:level',
        'off:manual_only',
        'off:no_ai_consent',
        'off:no_cross_border_consent',
        'off:no_provider',
        'off:settings_off',
        'off:task_off',
        'replay',
        'self_hosted',
      ].sort(),
    );
  });

  it('is deterministic and does not change its input', () => {
    for (const { i, r } of table.slice(0, 5000)) {
      const copy = structuredClone(i);
      expect(decideAiRoute(i)).toEqual(r);
      expect(i).toEqual(copy);
    }
  });
});

// The gates, each a condition that alone must keep a task from running, whatever the rule order.
const LLM = (task: AiTask) => (LLM_TASKS as readonly AiTask[]).includes(task);
const SELF_HOSTED = (task: AiTask) => SELF_HOSTED_TASKS.includes(task);
const FICTIONAL = (d: Deployment) => d === 'development' || d === 'test' || d === 'demo';

/** Inputs that turn the task off whatever else holds (the person, the settings, the level). */
function blocked(i: AiRouteInput): boolean {
  return (
    i.manualOnly ||
    i.consents.aiProcessing !== 'granted' ||
    !i.switches.aiEnabled ||
    !i.switches.taskEnabled ||
    (i.task === 'translation' && !i.switches.machineTranslationEnabled) ||
    i.level !== 1
  );
}

/** What each reason claims about the input: an off route with this reason means the claim holds. */
const REASON_HOLDS: Record<Extract<AiRoute, { kind: 'off' }>['reason'], (i: AiRouteInput) => boolean> = {
  manual_only: (i) => i.manualOnly,
  consent_withdrawn: (i) => i.consents.aiProcessing === 'withdrawn',
  no_ai_consent: (i) => i.consents.aiProcessing === 'refused' || i.consents.aiProcessing === 'none',
  settings_off: (i) => !i.switches.aiEnabled,
  task_off: (i) =>
    !i.switches.taskEnabled || (i.task === 'translation' && !i.switches.machineTranslationEnabled),
  level: (i) => i.level !== 1,
  no_cross_border_consent: (i) => LLM(i.task) && !i.consents.crossBorderTransfer,
  eval_gate: (i) => LLM(i.task) && !i.available.evalGate,
  no_provider: (i) =>
    (SELF_HOSTED(i.task) && !i.available.selfHosted) ||
    (LLM(i.task) &&
      !(i.available.replay && FICTIONAL(i.deployment)) &&
      (!i.switches.foreignEnabled || !i.available.foreign)),
};

/** Each change closes one gate (or keeps it closed); none may turn an off route into a running one. */
const CLOSE_ONE_GATE: Array<(i: AiRouteInput) => AiRouteInput> = [
  (i) => ({ ...i, manualOnly: true }),
  (i) => ({ ...i, consents: { ...i.consents, aiProcessing: 'refused' } }),
  (i) => ({ ...i, consents: { ...i.consents, aiProcessing: 'none' } }),
  (i) => ({ ...i, consents: { ...i.consents, aiProcessing: 'withdrawn' } }),
  (i) => ({ ...i, consents: { ...i.consents, crossBorderTransfer: false } }),
  (i) => ({ ...i, switches: { ...i.switches, aiEnabled: false } }),
  (i) => ({ ...i, switches: { ...i.switches, taskEnabled: false } }),
  (i) => ({ ...i, switches: { ...i.switches, foreignEnabled: false } }),
  (i) => ({ ...i, switches: { ...i.switches, machineTranslationEnabled: false } }),
  (i) => ({ ...i, level: i.level === 1 ? 2 : 3 }),
  (i) => ({ ...i, deployment: 'production' }),
  (i) => ({ ...i, available: { ...i.available, replay: false } }),
  (i) => ({ ...i, available: { ...i.available, selfHosted: false } }),
  (i) => ({ ...i, available: { ...i.available, foreign: false } }),
  (i) => ({ ...i, available: { ...i.available, evalGate: false } }),
];

describe('decideAiRoute: invariants that do not depend on the rule order', () => {
  const table: Array<{ i: AiRouteInput; r: AiRoute }> = [];
  for (const i of allInputs()) table.push({ i, r: decideAiRoute(i) });

  it('gives a reason only when its condition holds in the input, for every reason code', () => {
    const wrong: Array<{ reason: string; i: AiRouteInput }> = [];
    const seen = new Set<string>();
    for (const { i, r } of table) {
      if (r.kind !== 'off') continue;
      seen.add(r.reason);
      if (!REASON_HOLDS[r.reason](i)) wrong.push({ reason: r.reason, i });
    }
    expect(wrong.slice(0, 3)).toEqual([]);
    expect([...seen].sort()).toEqual(Object.keys(REASON_HOLDS).sort());
  });

  it('runs nothing while a blocking input holds, whichever it is', () => {
    expect(table.filter(({ i, r }) => blocked(i) && r.kind !== 'off').slice(0, 3)).toEqual([]);
  });

  it('runs a task only on the path its own gates open', () => {
    for (const { i, r } of table) {
      if (r.kind === 'off') continue;
      expect(blocked(i)).toBe(false);
      if (r.kind === 'self_hosted') expect(SELF_HOSTED(i.task) && i.available.selfHosted).toBe(true);
      if (r.kind === 'replay')
        expect(LLM(i.task) && i.available.replay && FICTIONAL(i.deployment)).toBe(true);
      if (r.kind === 'foreign') {
        expect(LLM(i.task)).toBe(true);
        expect(i.consents.crossBorderTransfer && i.switches.foreignEnabled).toBe(true);
        expect(i.available.evalGate && i.available.foreign).toBe(true);
      }
    }
  });

  it('never opens a route when one more gate is closed', () => {
    const opened: Array<{ from: AiRouteInput; to: AiRouteInput; route: AiRoute }> = [];
    for (const { i, r } of table) {
      if (r.kind !== 'off') continue;
      for (const close of CLOSE_ONE_GATE) {
        const next = close(i);
        const route = decideAiRoute(next);
        if (route.kind !== 'off') opened.push({ from: i, to: next, route });
      }
    }
    expect(opened.slice(0, 3)).toEqual([]);
  });

  it('decides a self-hosted task without the foreign inputs, and an LLM task without the self-hosted engine', () => {
    for (const { i, r } of table) {
      if (SELF_HOSTED(i.task)) {
        for (const deployment of DEPLOYMENTS) {
          const other = decideAiRoute({
            ...i,
            deployment,
            consents: { ...i.consents, crossBorderTransfer: !i.consents.crossBorderTransfer },
            switches: { ...i.switches, foreignEnabled: !i.switches.foreignEnabled },
            available: {
              ...i.available,
              replay: !i.available.replay,
              foreign: !i.available.foreign,
              evalGate: !i.available.evalGate,
            },
          });
          if (JSON.stringify(other) !== JSON.stringify(r)) expect({ i, deployment, other }).toEqual({ i, r });
        }
      } else {
        const other = decideAiRoute({
          ...i,
          available: { ...i.available, selfHosted: !i.available.selfHosted },
        });
        if (JSON.stringify(other) !== JSON.stringify(r)) expect({ i, other }).toEqual({ i, r });
      }
    }
  });
});

describe('decideAiRoute: named rows', () => {
  it.each<[string, AiRouteInput, AiRoute]>([
    ['the open foreign path', BASE, { kind: 'foreign', provider: 'anthropic' }],
    ['manual-only wins over everything', input({ manualOnly: true }), { kind: 'off', reason: 'manual_only' }],
    [
      'a withdrawal after submission stops the next call',
      input({ consents: { aiProcessing: 'withdrawn' } }),
      { kind: 'off', reason: 'consent_withdrawn' },
    ],
    [
      '"without AI"',
      input({ consents: { aiProcessing: 'refused' } }),
      { kind: 'off', reason: 'no_ai_consent' },
    ],
    [
      'consent at an older wording (none)',
      input({ consents: { aiProcessing: 'none' } }),
      { kind: 'off', reason: 'no_ai_consent' },
    ],
    [
      'AI off holding-wide',
      input({ switches: { aiEnabled: false } }),
      { kind: 'off', reason: 'settings_off' },
    ],
    ['the task off', input({ switches: { taskEnabled: false } }), { kind: 'off', reason: 'task_off' }],
    [
      'translation without machine translation',
      input({ task: 'translation', switches: { machineTranslationEnabled: false } }),
      { kind: 'off', reason: 'task_off' },
    ],
    ['C2', input({ level: 2 }), { kind: 'off', reason: 'level' }],
    ['C3', input({ level: 3, task: 'stt' }), { kind: 'off', reason: 'level' }],
    ['speech-to-text, self-hosted', input({ task: 'stt' }), { kind: 'self_hosted' }],
    [
      'OCR without a self-hosted engine',
      input({ task: 'ocr', available: { selfHosted: false } }),
      { kind: 'off', reason: 'no_provider' },
    ],
    [
      'embedding never goes abroad, even with every foreign gate open',
      input({ task: 'embedding', available: { selfHosted: false } }),
      { kind: 'off', reason: 'no_provider' },
    ],
    ['replay in the demo', input({ deployment: 'demo', available: { replay: true } }), { kind: 'replay' }],
    [
      'no replay in staging: the foreign path decides',
      input({ deployment: 'staging', available: { replay: true }, switches: { foreignEnabled: false } }),
      { kind: 'off', reason: 'no_provider' },
    ],
    [
      'foreign path off (always, until slice 1.7)',
      input({ switches: { foreignEnabled: false } }),
      { kind: 'off', reason: 'no_provider' },
    ],
    [
      'no cross-border consent',
      input({ consents: { crossBorderTransfer: false } }),
      { kind: 'off', reason: 'no_cross_border_consent' },
    ],
    [
      'no accepted eval report for this build',
      input({ available: { evalGate: false } }),
      { kind: 'off', reason: 'eval_gate' },
    ],
    ['no provider client', input({ available: { foreign: false } }), { kind: 'off', reason: 'no_provider' }],
  ])('%s', (_name, i, route) => {
    expect(decideAiRoute(i)).toEqual(route);
  });
});

describe('decideAiRoute: the signature holds only live values', () => {
  it('takes exactly the task, the level, manual-only, the live consents, the live switches, the deployment and availability', () => {
    expectTypeOf<keyof AiRouteInput>().toEqualTypeOf<
      'task' | 'level' | 'manualOnly' | 'consents' | 'switches' | 'deployment' | 'available'
    >();
    expectTypeOf<keyof AiRouteInput['consents']>().toEqualTypeOf<'aiProcessing' | 'crossBorderTransfer'>();
    expectTypeOf<keyof AiRouteInput['switches']>().toEqualTypeOf<
      'aiEnabled' | 'taskEnabled' | 'foreignEnabled' | 'machineTranslationEnabled'
    >();
    expectTypeOf<keyof AiRouteInput['available']>().toEqualTypeOf<
      'replay' | 'selfHosted' | 'foreign' | 'evalGate'
    >();
    expectTypeOf(decideAiRoute).parameters.toEqualTypeOf<[AiRouteInput]>();
    expect(decideAiRoute.length).toBe(1);
    // A cached route, a remembered consent or a force flag cannot be passed.
    // @ts-expect-error: no such input
    decideAiRoute({ ...BASE, route: { kind: 'foreign', provider: 'anthropic' } });
    // @ts-expect-error: no such input
    decideAiRoute({ ...BASE, consents: { ...BASE.consents, snapshot: 'granted' } });
  });

  it('reads nothing but its argument: no clock, environment, randomness or other module', () => {
    const source = readFileSync(new URL('../src/modules/llm/route.ts', import.meta.url), 'utf8');
    const code = source
      .split('\n')
      .filter((line) => !/^\s*(\/\/|\/\*|\*)/.test(line))
      .join('\n');
    const imports = [...code.matchAll(/from '([^']+)'/g)].map((m) => m[1]);
    expect(imports).toEqual(['@/platform/deployment']);
    for (const forbidden of ['process.', 'Date', 'Math.random', 'globalThis', 'await ', 'let ']) {
      expect(code.includes(forbidden), forbidden).toBe(false);
    }
  });
});

describe('the database rows to route inputs', () => {
  it('names a settings switch for every task, matching the settings registry', () => {
    expect(Object.keys(TASK_SWITCH_KEYS).sort()).toEqual([...AI_TASKS].sort());
    expect(Object.values(TASK_SWITCH_KEYS).sort()).toEqual([...AI_TASK_CODES].sort());
  });

  it('reads a missing task switch as off and an unknown consent state as none', () => {
    const row = {
      ai_enabled: true,
      foreign_enabled: false,
      machine_translation_enabled: true,
      tasks: { stt: true },
    };
    expect(switchesFor('stt', row)).toEqual({
      aiEnabled: true,
      taskEnabled: true,
      foreignEnabled: false,
      machineTranslationEnabled: true,
    });
    expect(switchesFor('ocr', row).taskEnabled).toBe(false);
    expect(consentsFrom({ ai_processing: 'granted', cross_border_transfer: true })).toEqual({
      aiProcessing: 'granted',
      crossBorderTransfer: true,
    });
    expect(consentsFrom({ ai_processing: 'maybe', cross_border_transfer: false }).aiProcessing).toBe('none');
  });
});
