import type { Actor } from '@/modules/access/types';
import { type Db, withActor } from '@/platform/db';
import { isUuid } from '@/platform/ids';
import { actorContext } from './context';

// The names of rejection reasons for the person a reason is shown to (slice 1.3: the reason of a refused
// rights request, in Cabinet → Privacy). No dictionary.read role is needed: row-level security
// (rejection_reasons_app_read) returns only the reasons of the holding and of the companies the person
// belongs to, so an ID the person may not read is simply missing from the answer. Names are dictionary
// data per locale, not interface text.

/** Reason ID → names per locale, for the IDs the actor may read; other IDs are left out. */
export async function rejectionReasonNames(
  db: Db,
  actor: Actor,
  ids: readonly string[],
): Promise<Map<string, Record<string, string>>> {
  const wanted = [...new Set(ids.filter(isUuid))];
  if (wanted.length === 0) return new Map();
  const rows = await withActor(db, actorContext(actor), (tx) =>
    tx.selectFrom('tema.rejection_reasons').select(['id', 'name_i18n']).where('id', 'in', wanted).execute(),
  );
  return new Map(rows.map((r) => [r.id, r.name_i18n as Record<string, string>]));
}
