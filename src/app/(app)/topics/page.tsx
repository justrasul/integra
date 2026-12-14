import type { Metadata } from 'next';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { guardedTitle } from '@/app/_lib/page-title';
import { requestFormat } from '@/app/_lib/request-format';
import { requirePageActor } from '@/app/_lib/session';
import { ASSESSMENT_BADGE, assessmentKey, stageKey } from '@/app/(app)/cabinet/display';
import { Forbidden } from '@/components/Forbidden';
import { PageHeader } from '@/components/PageHeader';
import { type Actor, ForbiddenError } from '@/modules/access';
import { type DecisionQueueRow, decisionQueueCompanies, listDecisionQueue } from '@/modules/pipeline';
import { db } from '@/platform/db';
import { staffNames } from './staff';

const allowed = (actor: Actor) => decisionQueueCompanies(actor).length > 0;

export async function generateMetadata(): Promise<Metadata> {
  return guardedTitle(allowed, async () => (await getTranslations('decision.queue'))('title'));
}

/**
 * The decision queue (slice 1.4): the topics on which a decision is open to the actor now — as a
 * curator, or as the top executive on an escalated topic. Escalated topics first, by due time; never
 * ordered by score. Opening it records decision.queue_viewed (listDecisionQueue) before anything is
 * shown. The dashboard's "Waiting for you" (slice 1.5) replaces it on the home screen.
 */
export default async function DecisionQueuePage() {
  const actor = await requirePageActor('/topics');
  if (!allowed(actor)) return <Forbidden />;
  let rows: DecisionQueueRow[];
  try {
    rows = await listDecisionQueue(db(), actor);
  } catch (err) {
    if (err instanceof ForbiddenError) return <Forbidden />;
    throw err;
  }
  const t = await getTranslations();
  const fmt = await requestFormat();
  const names = await staffNames(actor, fmt.locale);

  return (
    <>
      <PageHeader title={t('decision.queue.title')} subtitle={t('decision.queue.subtitle')} />
      <div className="flex max-w-3xl flex-col gap-4" data-testid="decision-queue">
        {rows.length === 0 ? (
          <p className="notice notice-info" data-testid="decision-queue-empty">
            {t('decision.queue.empty')}
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {rows.map((row) => {
              const stage = stageKey(row.stage);
              return (
                <li
                  key={row.topicId}
                  className="card flex flex-col gap-2 p-4"
                  data-testid="decision-queue-topic"
                  data-public-id={row.publicId}
                  data-escalated={row.escalation ? 'true' : 'false'}
                >
                  <span className="flex flex-wrap items-center justify-between gap-2">
                    <span className="mono font-semibold">{row.publicId}</span>
                    <span className="hint">
                      <bdi>{names.company(row.companyId)}</bdi>
                    </span>
                  </span>
                  <span>
                    {row.title ? (
                      <bdi data-user-content="" lang={row.originalLanguage} dir="auto">
                        {row.title}
                      </bdi>
                    ) : (
                      <span className="text-muted">{t('cabinet.untitled')}</span>
                    )}
                  </span>
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="badge badge-neutral" data-stage={row.stage}>
                      {stage ? t(stage as 'topic.stage.new') : t('topic.stage.other')}
                    </span>
                    <span className={`badge ${ASSESSMENT_BADGE[row.assessmentMode]}`}>
                      {t(assessmentKey(row.assessmentMode))}
                    </span>
                    {row.escalation ? (
                      <span
                        className="badge badge-warn whitespace-normal"
                        data-testid="decision-queue-escalated"
                      >
                        {row.escalation.dueAt
                          ? t('escalation.badgeDue', { date: fmt.date(row.escalation.dueAt) })
                          : t('escalation.badge')}
                      </span>
                    ) : null}
                  </span>
                  <Link
                    href={`/topics/${encodeURIComponent(row.publicId)}`}
                    className="btn btn-primary btn-sm self-start"
                    data-testid="decision-queue-open"
                  >
                    {t('decision.queue.open')}
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
        <p className="hint" data-testid="decision-queue-logged">
          {t('decision.queue.logged')}
        </p>
      </div>
    </>
  );
}
