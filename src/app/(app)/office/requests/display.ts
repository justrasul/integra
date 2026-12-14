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
