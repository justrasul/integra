import { type Actor, ForbiddenError } from '@/modules/access';
import { recordView } from '@/modules/audit';
import type { DecisionQueueRow } from '@/modules/pipeline';
import { type Clock, systemClock } from '@/platform/clock';
import { type Db, withActor } from '@/platform/db';
import { aggregateFunnel, type Funnel, readFunnelCountsIn } from './funnel';
import { type OverdueList, readOverdueIn } from './overdue';
import { waitingForYouIn } from './queue';
import { DASHBOARD_ROLES, membershipsIn } from './scope';

// The executive "Today" screen (docs/plans/stage-1.md slice 1.5; docs/PRODUCT.md DB-1;
// mobile-dashboard-ux: what needs my decision, what is stuck, then the funnel). One load runs under one
// company (a top-executive or protocol-office membership) and covers it and its subsidiaries up to the
// actor's level. It records dashboard.viewed (subject: the company; scope today:subtree) once, before any
// count or row is read; nothing per row. Codes, counts, IDs, times and the author's own titles only.

export interface Today {
  /** The company whose scope the screen ran under. */
  companyId: string;
  /** "Waiting for you": the actor's open escalations as the top executive; null when the actor holds no
   * top-executive membership in the company (the protocol office sees the funnel and the overdue list). */
  waiting: DecisionQueueRow[] | null;
  overdue: OverdueList;
  funnel: Funnel;
  /** The instant the overdue rules were applied at. */
  asOf: Date;
}

function isScopeRefusal(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'TL004';
}

/**
 * The Today screen of the company (see the file comment). Errors: ForbiddenError('dashboard.read') (no
 * top-executive or protocol-office membership in the company, or none with a second factor; TL004 from
 * the database maps to the same).
 */
export async function loadToday(
  db: Db,
  actor: Actor,
  options: { companyId: string },
  clock: Clock = systemClock,
): Promise<Today> {
  const roles = membershipsIn(actor, 'dashboard.read', DASHBOARD_ROLES, options.companyId);
  const [first] = roles;
  if (!first) throw new Error('membershipsIn returned no role');
  const executive = roles.find((r) => r.role === 'top_executive') ?? null;
  const scope = [...new Set(roles.flatMap((r) => r.scopeCompanyIds))];
  const asOf = clock.now();
  try {
    return await withActor(db, { userId: actor.userId, requestId: actor.requestId }, async (tx) => {
      await recordView(
        tx,
        'dashboard.viewed',
        {
          companyId: options.companyId,
          id: options.companyId,
          actorRole: first.role,
          requestId: actor.requestId,
        },
        'subtree',
      );
      const waiting = executive ? await waitingForYouIn(tx, actor, executive.scopeCompanyIds) : null;
      const overdue = await readOverdueIn(tx, options.companyId, scope, asOf);
      const funnel = aggregateFunnel(await readFunnelCountsIn(tx, options.companyId));
      return { companyId: options.companyId, waiting, overdue, funnel, asOf };
    });
  } catch (error) {
    if (isScopeRefusal(error)) throw new ForbiddenError('dashboard.read');
    throw error;
  }
}
