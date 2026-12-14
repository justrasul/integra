import type { DsrSummary } from '@/modules/access';

// Shared by the register and the request page.

export const DSR_STATUSES = [
  'open',
  'answered',
  'refused',
] as const satisfies readonly DsrSummary['status'][];

export const DSR_STATUS_BADGE: Record<DsrSummary['status'], string> = {
  open: 'badge-warn',
  answered: 'badge-ok',
  refused: 'badge-bad',
};

export function isDsrStatus(value: unknown): value is DsrSummary['status'] {
  return typeof value === 'string' && (DSR_STATUSES as readonly string[]).includes(value);
}

/**
 * The company and its parents, up to the holding: the companies whose refusal reasons a request may use
 * (the database's TD004 check walks the same chain). A loop or a missing parent ends the walk.
 */
export function companyChain(
  companies: readonly { id: string; parentId: string | null }[],
  companyId: string,
): Set<string> {
  const byId = new Map(companies.map((c) => [c.id, c]));
  const chain = new Set<string>();
  let id: string | null = companyId;
  while (id !== null && !chain.has(id)) {
    chain.add(id);
    id = byId.get(id)?.parentId ?? null;
  }
  return chain;
}
