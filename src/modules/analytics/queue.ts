import type { Actor } from '@/modules/access';
import { type DecisionQueueRow, decisionQueueRowsIn } from '@/modules/pipeline';
import { sql, type Tx } from '@/platform/db';

// "Waiting for you" on the Today screen (docs/plans/stage-1.md slice 1.5): the escalations on which the
// actor may decide now as the top executive. tema.dashboard_queue() finds the candidates (the open
// escalations of the actor's top-executive scope that tema.topic_decision_open leaves to that role, never
// on a topic the actor authored); the rows are then built, checked and ordered by the decision queue of
// slice 1.4 (pipeline decisionQueueRowsIn), so the two lists cannot drift apart. No read event here: the
// Today screen writes one for the whole load.

/**
 * The actor's open escalations as the top executive, in the companies `companyIds` (the scope of the
 * screen), most urgent first. In the actor's transaction. TL004 without an actor (the caller maps it).
 */
export async function waitingForYouIn(
  tx: Tx,
  actor: Actor,
  companyIds: readonly string[],
): Promise<DecisionQueueRow[]> {
  const { rows } = await sql<{ topic_id: string; company_id: string }>`
    select topic_id, company_id from tema.dashboard_queue()`.execute(tx);
  const ids = rows.filter((r) => companyIds.includes(r.company_id)).map((r) => r.topic_id);
  return decisionQueueRowsIn(tx, actor, ids, { roles: ['top_executive'] });
}
