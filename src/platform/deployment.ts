// What an installation is (TEMA_DEPLOYMENT), independent of how it was built (NODE_ENV).
//
// One allow-list decides everything that is safe only on fictional data: demo mode and the demo seed,
// test doubles and local-only adapters, dropping the database, placeholder secrets. A deployment outside
// the list (staging and production today, and any name added later) is treated as one that may hold real
// data. An allow-list, never a deny-list of 'production' (security check SEC-F02).
//
// This file imports nothing, so env.ts, adapters.ts, dbadmin.ts and the modules can all share it.

export const DEPLOYMENTS = ['development', 'test', 'demo', 'staging', 'production'] as const;
export type Deployment = (typeof DEPLOYMENTS)[number];

/** Deployments that hold fictional data only: a developer machine, CI and the demo. */
export const FICTIONAL_DATA_DEPLOYMENTS = ['development', 'test', 'demo'] as const;

/** True only for a deployment on the allow-list; an unset or unknown name is false. */
export function holdsFictionalDataOnly(deployment: string | undefined): boolean {
  return (FICTIONAL_DATA_DEPLOYMENTS as readonly string[]).includes(deployment ?? '');
}

export function isDeployment(value: unknown): value is Deployment {
  return typeof value === 'string' && (DEPLOYMENTS as readonly string[]).includes(value);
}

/**
 * The deployment an environment names, or why it names none. TEMA_DEPLOYMENT must be set: there is no
 * fallback to NODE_ENV, because a process started without NODE_ENV (the worker, the command-line tools)
 * would then count as `development` and accept every test double. The one exception is the test runner
 * (NODE_ENV=test), which is `test`.
 */
export function resolveDeployment(
  source: Readonly<Record<string, string | undefined>>,
): { deployment: Deployment; problem?: undefined } | { deployment?: undefined; problem: string } {
  const named = source.TEMA_DEPLOYMENT?.trim();
  if (!named) {
    if (source.NODE_ENV === 'test') return { deployment: 'test' };
    return { problem: `TEMA_DEPLOYMENT is not set: set it to one of ${DEPLOYMENTS.join(', ')}` };
  }
  if (!isDeployment(named)) {
    return { problem: `TEMA_DEPLOYMENT is ${named}: it must be one of ${DEPLOYMENTS.join(', ')}` };
  }
  return { deployment: named };
}
