import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { cellText, subjectTypeLabel } from '@/app/_lib/audit-labels';
import { shortHash, shortId } from '@/app/_lib/names';
import { requestFormat } from '@/app/_lib/request-format';
import { requirePageActor } from '@/app/_lib/session';
import { topicIdFromParam } from '@/app/(app)/cabinet/display';
import { Forbidden } from '@/components/Forbidden';
import { PageHeader } from '@/components/PageHeader';
import { effectiveRoles, ForbiddenError } from '@/modules/access';
import {
  getTopicLogExtract,
  listTopicReadEvents,
  READ_VIEWS,
  TOPIC_READ_EVENTS_LIMIT,
  type TopicLogEntry,
  type TopicReadEvents,
} from '@/modules/audit';
import { isMessageKey, t as translate } from '@/modules/i18n';
import { topicIdOfPublicId } from '@/modules/pipeline';
import { db } from '@/platform/db';
import { isDomainError } from '@/platform/errors';

type Params = Promise<{ publicId: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { publicId } = await params;
  const t = await getTranslations('topic.log');
  const id = topicIdFromParam(publicId);
  return { title: id ? t('pageTitle', { id }) : t('title') };
}

const CHAIN_BADGE: Record<TopicLogEntry['chainStatus'], string> = {
  verified: 'badge-ok',
  failed: 'badge-bad',
  not_verified: 'badge-neutral',
};

/**
 * A topic's log extract (slice 1.4): the decision-lane entries of the topic and its submission across
 * every chain that carries them, oldest first, with each chain's status from the last verifier run. The
 * actor's ID is shown only to a holder of topic.read_log; everyone else sees the role. audit.topic_extract
 * records the audit.log_viewed read event before it returns. For the auditor role the reads lane of the
 * topic follows (who opened the card, the parties at the conflict step, the sources, this log).
 */
export default async function TopicLogPage({ params }: { params: Params }) {
  const { publicId: raw } = await params;
  const actor = await requirePageActor(`/topics/${encodeURIComponent(raw)}/log`);
  const publicId = topicIdFromParam(raw);
  if (!publicId) notFound();
  const topicId = await topicIdOfPublicId(db(), actor, publicId);
  if (!topicId) notFound();
  let entries: TopicLogEntry[];
  try {
    entries = await getTopicLogExtract(db(), actor, topicId);
  } catch (err) {
    if (err instanceof ForbiddenError) return <Forbidden />;
    if (isDomainError(err) && err.code === 'errors.not_found') notFound();
    throw err;
  }
  const auditor = effectiveRoles(actor).some((r) => r.role === 'auditor');
  const reads: TopicReadEvents | null = auditor ? await listTopicReadEvents(db(), actor, topicId) : null;

  const t = await getTranslations();
  const fmt = await requestFormat();
  // Codes are never shown raw (slice 1.4 review fix): an action, role or view the catalogs do not name
  // reads as a generic label, and the code stays in a data attribute for support.
  const label = (action: string) => {
    const key = `audit.actions.${action}`;
    return isMessageKey(key) ? translate(fmt.locale, key) : t('topic.log.otherAction');
  };
  const role = (code: string | null) => {
    if (!code) return null;
    if (code === 'system') return t('audit.entry.system');
    const key = `common.roles.${code}`;
    return isMessageKey(key) ? translate(fmt.locale, key) : t('topic.log.otherRole');
  };
  const subject = (type: string | null, id: string | null) =>
    type
      ? cellText(
          subjectTypeLabel(type, isMessageKey, (key) => translate(fmt.locale, key)),
          shortId(id),
        )
      : null;
  // The verifier run's date is formatted on the server and marked as a <time> inside the sentence.
  const chainVerifiedLabel = (status: TopicLogEntry['chainStatus'], at: Date | null) =>
    at
      ? t.rich(`topic.log.chain.${status}`, {
          date: fmt.dateTime(at),
          time: (chunks) => <time dateTime={at.toISOString()}>{chunks}</time>,
        })
      : t('topic.log.chain.never');

  return (
    <>
      <PageHeader title={t('topic.log.pageTitle', { id: publicId })} subtitle={t('topic.log.subtitle')} />
      <div className="flex max-w-3xl flex-col gap-4" data-testid="topic-log" data-public-id={publicId}>
        <section className="card p-5" aria-labelledby="topic-log-entries" data-testid="topic-log-entries">
          <h2 id="topic-log-entries" className="text-lg font-bold">
            {t('topic.log.decisions')}
          </h2>
          {entries.length === 0 ? (
            <p className="mt-2 text-muted">{t('topic.log.empty')}</p>
          ) : (
            <ol className="mt-3 flex flex-col gap-2">
              {entries.map((e) => (
                <li
                  key={`${e.companyId}-${e.seq}`}
                  className="flex flex-col gap-1 rounded-[12px] border border-line p-3"
                  data-testid="topic-log-entry"
                  data-action={e.action}
                  data-role={e.actorRole ?? ''}
                  data-chain={e.chainStatus}
                >
                  <span className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold">{label(e.action)}</span>
                    <time dateTime={e.at.toISOString()} className="hint">
                      {fmt.dateTime(e.at)}
                    </time>
                  </span>
                  <span
                    className="hint"
                    data-testid="topic-log-actor"
                    data-actor-shown={e.actorId ? 'true' : 'false'}
                  >
                    {e.actorRole === null && e.actorId === null
                      ? t('audit.entry.system')
                      : cellText(role(e.actorRole), e.actorId ? shortId(e.actorId) : null)}
                  </span>
                  {e.subjectType ? <span className="hint">{subject(e.subjectType, e.subjectId)}</span> : null}
                  <span className="flex flex-wrap items-center gap-2">
                    <span
                      className={`badge ${CHAIN_BADGE[e.chainStatus]} whitespace-normal`}
                      data-testid="topic-log-chain"
                    >
                      {chainVerifiedLabel(e.chainStatus, e.chainVerifiedAt)}
                    </span>
                    <span className="mono hint" data-raw="">
                      {shortHash(e.hash)}
                    </span>
                  </span>
                </li>
              ))}
            </ol>
          )}
          <p className="hint mt-3">{t('topic.log.actorNote')}</p>
        </section>

        {reads ? (
          <section className="card p-5" aria-labelledby="topic-log-reads" data-testid="topic-log-reads">
            <h2 id="topic-log-reads" className="text-lg font-bold">
              {t('topic.log.reads')}
            </h2>
            <p className="hint">{t('topic.log.readsIntro')}</p>
            {reads.events.length === 0 ? (
              <p className="mt-2 text-muted">{t('topic.log.readsEmpty')}</p>
            ) : (
              <ol className="mt-3 flex flex-col gap-2">
                {reads.events.map((r) => (
                  <li
                    key={r.id}
                    className="flex flex-col gap-1 rounded-[12px] border border-line p-3"
                    data-testid="topic-log-read"
                    data-view={r.view ?? ''}
                    data-scope={r.scope ?? ''}
                    data-role={r.actorRole ?? ''}
                  >
                    <span className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold">
                        {r.view ? label(READ_VIEWS[r.view].label) : t('topic.log.otherView')}
                      </span>
                      <time dateTime={r.at.toISOString()} className="hint">
                        {fmt.dateTime(r.at)}
                      </time>
                    </span>
                    <span className="hint">{cellText(role(r.actorRole), shortId(r.actorId))}</span>
                  </li>
                ))}
              </ol>
            )}
            {reads.truncated ? (
              <p className="hint mt-3" data-testid="topic-log-reads-truncated">
                {t('topic.log.readsTruncated', { count: TOPIC_READ_EVENTS_LIMIT })}
              </p>
            ) : null}
          </section>
        ) : null}

        <p className="hint" data-testid="topic-log-logged">
          {t('topic.log.logged')}
        </p>
        <p>
          <Link href={`/topics/${encodeURIComponent(publicId)}`} className="btn btn-secondary">
            {t('topic.log.back')}
          </Link>
        </p>
      </div>
    </>
  );
}
