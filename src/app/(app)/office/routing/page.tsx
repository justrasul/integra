import type { Metadata } from 'next';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { localizedName, shortId } from '@/app/_lib/names';
import { guardedTitle } from '@/app/_lib/page-title';
import { requestFormat } from '@/app/_lib/request-format';
import { requirePageActor } from '@/app/_lib/session';
import { ASSESSMENT_BADGE, assessmentKey, stageKey } from '@/app/(app)/cabinet/display';
import { Forbidden } from '@/components/Forbidden';
import { PageHeader } from '@/components/PageHeader';
import { type Actor, ForbiddenError } from '@/modules/access';
import { dictionaries } from '@/modules/config';
import { listRoutingQueue, type RoutingQueue, routingQueueCompanies } from '@/modules/pipeline';
import { db } from '@/platform/db';

type Search = Promise<{ company?: string; routed?: string; action?: string }>;

const allowed = (actor: Actor) => routingQueueCompanies(actor).length > 0;

export async function generateMetadata(): Promise<Metadata> {
  return guardedTitle(allowed, async () => (await getTranslations('routing'))('title'));
}

/**
 * The routing queue of the protocol office (slice 1.3; routing from slice 1.4): the topics not routed
 * yet, grouped by queue code — `unassigned` while a topic names no company, else the proposed company —
 * rendered from the catalog and the company dictionary. Each topic opens the routing form; a topic
 * resubmitted with another company is marked "Re-routing required". Opening it records
 * routing.queue_viewed (listRoutingQueue) before anything is shown.
 */
export default async function RoutingQueuePage({ searchParams }: { searchParams: Search }) {
  const actor = await requirePageActor('/office/routing');
  const scopes = routingQueueCompanies(actor);
  if (scopes.length === 0) return <Forbidden />;
  const { company, routed, action } = await searchParams;
  const routedId = routed && /^T-\d{4}-\d{6}$/.test(routed) ? routed : null;
  const companyId = company && scopes.includes(company) ? company : (scopes[0] as string);

  let queue: RoutingQueue;
  try {
    queue = await listRoutingQueue(db(), actor, { companyId });
  } catch (err) {
    if (err instanceof ForbiddenError) return <Forbidden />;
    throw err;
  }
  const t = await getTranslations();
  const fmt = await requestFormat();
  const companies = await dictionaries.list(db(), actor, 'company', { includeInactive: true });
  const nameOf = (id: string) => {
    const entry = companies.find((c) => c.id === id);
    return entry ? localizedName(entry.name, fmt.locale) : shortId(id);
  };
  const total = queue.groups.reduce((n, g) => n + g.topics.length, 0);

  return (
    <>
      <PageHeader title={t('routing.title')} subtitle={t('routing.subtitle')} />
      <div className="flex max-w-3xl flex-col gap-4" data-testid="routing-queue" data-company={companyId}>
        {scopes.length > 1 ? (
          <nav aria-label={t('office.requests.company')} className="flex flex-wrap gap-2">
            {scopes.map((id) => (
              <Link
                key={id}
                href={`/office/routing?company=${id}`}
                aria-current={id === companyId ? 'page' : undefined}
                className={`btn btn-sm ${id === companyId ? 'btn-primary' : 'btn-secondary'}`}
              >
                <bdi>{nameOf(id)}</bdi>
              </Link>
            ))}
          </nav>
        ) : null}
        {routedId ? (
          <p className="notice notice-ok" role="status" data-testid="routing-done">
            {t(action === 'reroute' ? 'routing.rerouted' : 'routing.routed', { id: routedId })}
          </p>
        ) : null}
        <p className="font-semibold" data-testid="routing-scope">
          {t('routing.scope', { company: nameOf(companyId) })}
        </p>
        {total === 0 ? (
          <p className="notice notice-info" data-testid="routing-empty">
            {t('routing.empty')}
          </p>
        ) : (
          queue.groups.map((group) => (
            <section
              key={group.group}
              className="card p-5"
              aria-labelledby={`routing-group-${group.group}`}
              data-testid="routing-group"
              data-group={group.group}
            >
              <h2
                id={`routing-group-${group.group}`}
                className="flex flex-wrap items-baseline gap-2 text-lg font-bold"
              >
                {group.group === 'unassigned' ? (
                  t('routing.queue.unassigned')
                ) : (
                  <bdi>{nameOf(group.group)}</bdi>
                )}
                <span className="hint font-normal">{t('routing.count', { count: group.topics.length })}</span>
              </h2>
              <ul className="mt-3 flex flex-col gap-2">
                {group.topics.map((topic) => {
                  const stage = stageKey(topic.stage);
                  return (
                    <li
                      key={topic.topicId}
                      className="flex flex-col gap-1 rounded-[12px] border border-line p-3"
                      data-testid="routing-topic"
                      data-public-id={topic.publicId}
                      data-rerouting={topic.reroutingRequired ? 'true' : 'false'}
                    >
                      <span className="flex flex-wrap items-center justify-between gap-2">
                        <span className="mono font-semibold">{topic.publicId}</span>
                        <span className="hint">
                          {t('routing.received', { date: fmt.date(topic.createdAt) })}
                        </span>
                      </span>
                      <span>
                        {topic.title ? (
                          <bdi data-user-content="" lang={topic.originalLanguage} dir="auto">
                            {topic.title}
                          </bdi>
                        ) : (
                          <span className="text-muted">{t('cabinet.untitled')}</span>
                        )}
                      </span>
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="badge badge-neutral" data-stage={topic.stage}>
                          {stage ? t(stage as 'topic.stage.new') : t('topic.stage.other')}
                        </span>
                        <span className={`badge ${ASSESSMENT_BADGE[topic.assessmentMode]}`}>
                          {t(assessmentKey(topic.assessmentMode))}
                        </span>
                        <span className="badge badge-neutral">
                          {t(
                            topic.confidentiality === 2
                              ? 'common.confidentiality.c2'
                              : 'common.confidentiality.c1',
                          )}
                        </span>
                        {topic.reroutingRequired ? (
                          <span
                            className="badge badge-warn whitespace-normal"
                            data-testid="routing-topic-rerouting"
                          >
                            {t('routing.reroutingBadge')}
                          </span>
                        ) : null}
                      </span>
                      {topic.stage === 'scored' ? (
                        <Link
                          href={`/office/routing/${encodeURIComponent(topic.publicId)}`}
                          className="btn btn-primary btn-sm self-start"
                          data-testid="routing-open"
                        >
                          {t('routing.open')}
                        </Link>
                      ) : (
                        <span className="hint">{t('routing.notScored')}</span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))
        )}
        <p className="hint" data-testid="routing-logged">
          {t('routing.logged')}
        </p>
      </div>
    </>
  );
}
