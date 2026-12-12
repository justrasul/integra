import { appendAudit } from '@/modules/audit';
import { isSupportedLocale } from '@/modules/i18n';
import { type Db, sql, withActor } from '@/platform/db';
import { DomainError } from '@/platform/errors';
import type { Actor } from './types';

// People's own settings.

/**
 * Sets the actor's interface language. Only locales offered by the i18n registry are accepted.
 * Logged as user.locale_changed on the holding's chain (a person's settings are holding-wide).
 */
export async function setUserLocale(db: Db, actor: Actor, tag: string): Promise<void> {
  if (!isSupportedLocale(tag)) throw new DomainError('errors.field.invalid_format', { field: 'locale' });
  await withActor(db, { userId: actor.userId }, async (tx) => {
    const user = await tx
      .selectFrom('tema.users')
      .select(['id', 'locale'])
      .where('id', '=', actor.userId)
      .forUpdate()
      .executeTakeFirst();
    if (!user) throw new DomainError('errors.not_found');
    if (user.locale === tag) return;
    await tx.updateTable('tema.users').set({ locale: tag }).where('id', '=', actor.userId).execute();
    const holding = await sql<{ id: string | null }>`select tema.holding_id() as id`.execute(tx);
    const holdingId = holding.rows[0]?.id;
    if (!holdingId) throw new Error('no holding company: the change cannot be logged');
    await appendAudit(tx, {
      companyId: holdingId,
      action: 'user.locale_changed',
      actor: { id: actor.userId, role: null },
      subject: { type: 'user', id: actor.userId },
      before: { locale: user.locale },
      after: { locale: tag },
      requestId: actor.requestId ?? null,
    });
  });
}
