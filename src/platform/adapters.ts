// Adapter selection from the environment (docs/plans/stage-1.md §D.2). Each port has one variable that
// names its adapter; the later slices construct the adapter from the selection made here, so the rules
// below hold for every one of them:
//
// - A test double (`fake`, `fixed`, `replay`) and the file-system object store are allowed only where the
//   deployment is development, test or demo. Staging and production refuse them: an allow-list, not a
//   deny-list of 'production' (the lesson of security check SEC-F02).
// - `process` (the local sandbox runner without Docker) converts only generated fictional fixtures, and
//   only in development and test: it runs as root on the host and its isolation is a local one
//   (src/platform/sandbox/process.ts), so a demo machine, which may meet files a person brings, does
//   not take it (review of slice 1.1a). Staging and production refuse it as a local adapter.
// - SANDBOX_ALLOW_UNISOLATED=1 (the process runner without `unshare -n`, when not root) is accepted only in
//   development (§D.2 "SandboxRunner").
// - In development, test and demo an unset variable takes the double; in staging and production it has no
//   default, except where the default sends nothing anywhere (LLM_ADAPTER and TRANSLATOR_ADAPTER: `none`).
// - An unknown value is refused everywhere.
//
// This file reads only the variables it is given (process.env by default) and imports no module.
// The allow-list is the shared one of src/platform/deployment.ts.

import { type Deployment, FICTIONAL_DATA_DEPLOYMENTS, holdsFictionalDataOnly } from './deployment';

export type { Deployment };

/** Deployments where test doubles and local-only adapters may run: the shared allow-list. */
export const TEST_DOUBLE_DEPLOYMENTS: readonly Deployment[] = FICTIONAL_DATA_DEPLOYMENTS;

interface PortSpec {
  /** Environment variable naming the adapter. */
  variable: string;
  /** Adapters allowed in every deployment. */
  real: readonly string[];
  /** Test doubles and local-only adapters: development, test and demo only. */
  local: readonly string[];
  /** Used when the variable is unset in development, test and demo. */
  localDefault: string;
  /** Local adapters allowed in development and test only (not demo). */
  devTestOnly?: readonly string[];
  /** Used when the variable is unset in staging and production; absent means "must be set". */
  productionDefault?: string;
}

export const ADAPTER_PORTS = {
  objectStore: { variable: 'OBJECT_STORE_ADAPTER', real: ['s3'], local: ['fs'], localDefault: 'fs' },
  antivirus: { variable: 'ANTIVIRUS_ADAPTER', real: ['clamd'], local: ['fake'], localDefault: 'fake' },
  sandbox: {
    variable: 'SANDBOX_ADAPTER',
    real: ['spool'],
    local: ['process', 'fake'],
    localDefault: 'fake',
    devTestOnly: ['process'],
  },
  stt: { variable: 'STT_ADAPTER', real: ['sandbox'], local: ['fixed', 'fake'], localDefault: 'fake' },
  llm: {
    variable: 'LLM_ADAPTER',
    real: ['anthropic', 'none'],
    local: ['replay', 'fake'],
    localDefault: 'replay',
    productionDefault: 'none',
  },
  embedder: { variable: 'EMBEDDER_ADAPTER', real: ['sandbox'], local: ['hashing'], localDefault: 'hashing' },
  translator: {
    variable: 'TRANSLATOR_ADAPTER',
    real: ['none', 'llm'],
    local: ['fake'],
    localDefault: 'none',
    productionDefault: 'none',
  },
} as const satisfies Record<string, PortSpec>;

export type AdapterPort = keyof typeof ADAPTER_PORTS;
type Spec<P extends AdapterPort> = (typeof ADAPTER_PORTS)[P];
export type AdapterName<P extends AdapterPort> = Spec<P>['real'][number] | Spec<P>['local'][number];
export type AdapterSelection = { [P in AdapterPort]: AdapterName<P> };

export const ADAPTER_PORT_NAMES = Object.keys(ADAPTER_PORTS) as AdapterPort[];

export type AdapterProblem =
  | { code: 'adapter_unknown'; port: AdapterPort; variable: string; value: string }
  | { code: 'adapter_not_configured'; port: AdapterPort; variable: string }
  | { code: 'test_double_refused'; port: AdapterPort; variable: string; value: string }
  | { code: 'dev_test_adapter_refused'; port: AdapterPort; variable: string; value: string }
  | { code: 'unisolated_sandbox_refused'; variable: 'SANDBOX_ALLOW_UNISOLATED' };

export type EnvSource = Readonly<Record<string, string | undefined>>;

/** Deployments where a `devTestOnly` adapter may run. */
export const DEV_TEST_DEPLOYMENTS: readonly Deployment[] = ['development', 'test'];

function allowsLocal(deployment: Deployment): boolean {
  return holdsFictionalDataOnly(deployment);
}

/**
 * Reads the adapter variables. `selection` names an adapter for every port whose variable is valid for
 * this deployment; `problems` lists every refusal. Start-up refuses when `problems` is not empty
 * (src/platform/startup-checks.ts).
 */
export function readAdapters(
  deployment: Deployment,
  source: EnvSource = process.env,
): { selection: Partial<AdapterSelection>; problems: AdapterProblem[] } {
  const selection: Partial<Record<AdapterPort, string>> = {};
  const problems: AdapterProblem[] = [];
  for (const port of ADAPTER_PORT_NAMES) {
    const spec: PortSpec = ADAPTER_PORTS[port];
    const raw = source[spec.variable]?.trim();
    let value: string | undefined = raw ? raw : undefined;
    if (value === undefined) {
      value = allowsLocal(deployment) ? spec.localDefault : spec.productionDefault;
      if (value === undefined) {
        problems.push({ code: 'adapter_not_configured', port, variable: spec.variable });
        continue;
      }
    }
    if (spec.real.includes(value)) {
      selection[port] = value;
    } else if (spec.local.includes(value)) {
      if (!allowsLocal(deployment)) {
        problems.push({ code: 'test_double_refused', port, variable: spec.variable, value });
      } else if (spec.devTestOnly?.includes(value) && !DEV_TEST_DEPLOYMENTS.includes(deployment)) {
        problems.push({ code: 'dev_test_adapter_refused', port, variable: spec.variable, value });
      } else selection[port] = value;
    } else {
      problems.push({ code: 'adapter_unknown', port, variable: spec.variable, value });
    }
  }
  const unisolated = source.SANDBOX_ALLOW_UNISOLATED?.trim();
  if (unisolated && unisolated !== '0' && deployment !== 'development') {
    problems.push({ code: 'unisolated_sandbox_refused', variable: 'SANDBOX_ALLOW_UNISOLATED' });
  }
  return { selection: selection as Partial<AdapterSelection>, problems };
}

export class AdapterConfigError extends Error {
  readonly problems: readonly AdapterProblem[];
  constructor(problems: readonly AdapterProblem[]) {
    super(`Adapter configuration refused: ${problems.map(describeAdapterProblem).join('; ')}`);
    this.name = 'AdapterConfigError';
    this.problems = problems;
  }
}

/** The full selection, or AdapterConfigError listing every problem. */
export function selectAdapters(deployment: Deployment, source: EnvSource = process.env): AdapterSelection {
  const { selection, problems } = readAdapters(deployment, source);
  if (problems.length > 0) throw new AdapterConfigError(problems);
  return selection as AdapterSelection;
}

/** One line for the log; names the variable and the value, never anything else from the environment. */
export function describeAdapterProblem(p: AdapterProblem): string {
  switch (p.code) {
    case 'adapter_unknown':
      return `${p.variable}=${p.value} is not an adapter of ${p.port} (expected one of ${[
        ...ADAPTER_PORTS[p.port].real,
        ...ADAPTER_PORTS[p.port].local,
      ].join(', ')})`;
    case 'adapter_not_configured':
      return `${p.variable} must be set in this deployment (one of ${ADAPTER_PORTS[p.port].real.join(', ')})`;
    case 'test_double_refused':
      return `${p.variable}=${p.value} is a test double or local-only adapter; allowed only in ${TEST_DOUBLE_DEPLOYMENTS.join(', ')}`;
    case 'dev_test_adapter_refused':
      return `${p.variable}=${p.value} is allowed only in ${DEV_TEST_DEPLOYMENTS.join(', ')}`;
    case 'unisolated_sandbox_refused':
      return 'SANDBOX_ALLOW_UNISOLATED is accepted only when TEMA_DEPLOYMENT is development';
  }
}
