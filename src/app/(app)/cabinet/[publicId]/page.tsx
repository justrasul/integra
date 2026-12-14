import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { languageMessage } from '@/app/_lib/content-language';
import { nameIn, shortId } from '@/app/_lib/names';
import { hasAuthorRole } from '@/app/_lib/nav';
import { requestFormat } from '@/app/_lib/request-format';
import { requirePageActor } from '@/app/_lib/session';
import { CardFieldList } from '@/components/CardFieldList';
import { Forbidden } from '@/components/Forbidden';
import { PageHeader } from '@/components/PageHeader';
import { ForbiddenError } from '@/modules/access';
import { getIntakeOptions, getTopicSources } from '@/modules/intake';
import { getOwnTopic, listOwnTopics, type OwnTopic } from '@/modules/pipeline';
import { db } from '@/platform/db';
import { isDomainError } from '@/platform/errors';
import { ASSESSMENT_BADGE, assessmentKey, reasonKey, stageKey, topicIdFromParam } from '../display';

type Params = Promise<{ publicId: string }>;
type Search = Promise<{ registered?: string; sources?: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { publicId } = await params;
  // A well-formed topic ID, else the catalog's title: never the raw path segment (slice 1.3 review).
  const id = topicIdFromParam(publicId);
  return { title: id ?? (await getTranslations('cabinet.topic'))('card') };
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/**
 * The author's own topic (slice 1.3): its ID, stage ("New", then "Scored" with "Not AI-assessed" once
 * the scoring job has run), the confirmed card in the author's own words, and its history. Opening it
 * records topic.viewed in the read lane (getOwnTopic) before anything is shown. "Your text" opens the
 * segment viewer on request only (?sources=1), so topic.sources_viewed is recorded when the text is
 * shown, not on every visit (slice 1.3 review: the viewer had no screen).
 */
export default async function TopicPage({ params, searchParams }: { params: Params; searchParams: Search }) {
  const { publicId: raw } = await params;
  const publicId = topicIdFromParam(raw);
  const { registered, sources: sourcesParam } = await searchParams;
  const actor = await requirePageActor(publicId ? `/cabinet/${publicId}` : '/cabinet');
  if (!hasAuthorRole(actor)) return <Forbidden />;
  if (!publicId) notFound();

  const row = (await listOwnTopics(db(), actor)).find((x) => x.publicId === publicId);
  if (!row) notFound();
  let topic: OwnTopic;
  try {
    topic = await getOwnTopic(db(), actor, row.topicId);
  } catch (err) {
    if (err instanceof ForbiddenError) return <Forbidden />;
    if (isDomainError(err) && err.code === 'errors.not_found') notFound();
    throw err;
  }

  const showSources = sourcesParam === '1';
  const sources = showSources ? await getTopicSources(db(), actor, topic.topicId) : null;
  const t = await getTranslations();
  const fmt = await requestFormat();
  const options = await getIntakeOptions(db(), actor);
  const companyName = (id: string | null) => {
    if (!id) return null;
    const company = options.companies.find((c) => c.companyId === id);
    return company ? nameIn(company.nameI18n, fmt.locale) : shortId(id);
  };
  const stage = stageKey(topic.stage);
  const reason = reasonKey(topic.assessmentReason);
  const language = languageMessage(topic.originalLanguage);
  const card = topic.card;

  return (
    <>
      <PageHeader title={topic.publicId} subtitle={t('cabinet.topic.card')} />
      <div className="flex max-w-2xl flex-col gap-4" data-testid="topic-page">
        {registered === '1' ? (
          <p className="notice notice-ok" role="status" data-testid="topic-registered">
            {t('cabinet.topic.registered', { id: topic.publicId })}
          </p>
        ) : null}

        <section className="card p-5" data-testid="topic-facts">
          <dl className="grid grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-[12rem_minmax(0,1fr)]">
            <dt className="text-muted">{t('cabinet.topic.id')}</dt>
            <dd className="mono font-semibold" data-testid="topic-public-id">
              {topic.publicId}
            </dd>
            <dt className="text-muted">{t('cabinet.topic.stage')}</dt>
            <dd className="flex flex-wrap items-center gap-2">
              <span className="font-semibold" data-testid="topic-stage" data-stage={topic.stage}>
                {stage ? t(stage as 'topic.stage.new') : topic.stage}
              </span>
              <span
                className={`badge ${ASSESSMENT_BADGE[topic.assessmentMode]}`}
                data-testid="topic-assessment"
                data-mode={topic.assessmentMode}
                data-reason={topic.assessmentReason ?? ''}
              >
                {t(assessmentKey(topic.assessmentMode))}
              </span>
              {reason ? (
                <span className="hint basis-full" data-testid="topic-assessment-reason">
                  {t(reason)}
                </span>
              ) : null}
            </dd>
            <dt className="text-muted">{t('cabinet.topic.company')}</dt>
            <dd>
              <bdi>{companyName(topic.companyId)}</bdi>
            </dd>
            <dt className="text-muted">{t('cabinet.topic.level')}</dt>
            <dd>
              {t(topic.confidentiality === 2 ? 'common.confidentiality.c2' : 'common.confidentiality.c1')}
            </dd>
            <dt className="text-muted">{t('cabinet.topic.language')}</dt>
            <dd data-testid="topic-language" data-language={topic.originalLanguage}>
              {t(language.key, language.values)}
            </dd>
            <dt className="text-muted">{t('cabinet.topic.submitted')}</dt>
            <dd>
              <time dateTime={topic.createdAt.toISOString()}>{fmt.dateTime(topic.createdAt)}</time>
            </dd>
          </dl>
        </section>

        <section className="card p-5" aria-labelledby="topic-card-title" data-testid="topic-card">
          <h2 id="topic-card-title" className="text-lg font-bold">
            {t('cabinet.topic.card')}
          </h2>
          <div className="mt-3">
            <CardFieldList
              locale={fmt.locale}
              contentLanguage={topic.originalLanguage}
              testIdPrefix="topic-field"
              values={{
                title: topic.texts.title ?? null,
                summary: topic.texts.summary ?? null,
                ask: topic.texts.ask ?? null,
                counterparty: topic.texts.counterparty ?? null,
                timeline_text: topic.texts.timeline ?? null,
                author_brings: topic.texts.author_brings ?? null,
                company: companyName(asString(card.proposed_company_id)),
                amount_minor: asString(card.amount_minor),
                currency: asString(card.currency),
                timeline_date: asString(card.timeline_date),
              }}
            />
          </div>
        </section>

        <section
          id="sources"
          className="card p-5"
          aria-labelledby="topic-sources-title"
          data-testid="topic-sources"
          data-open={sources ? 'true' : 'false'}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="topic-sources-title" className="text-lg font-bold">
              {t('cabinet.topic.sources.title')}
            </h2>
            <Link
              href={
                sources
                  ? `/cabinet/${encodeURIComponent(topic.publicId)}`
                  : `/cabinet/${encodeURIComponent(topic.publicId)}?sources=1#sources`
              }
              className="btn btn-secondary btn-sm"
              data-testid="topic-sources-toggle"
            >
              {sources ? t('cabinet.topic.sources.hide') : t('cabinet.topic.sources.show')}
            </Link>
          </div>
          {sources ? (
            <>
              <p className="hint mt-1">{t('cabinet.topic.sources.intro')}</p>
              {sources.segments.length === 0 ? (
                <p className="mt-3 text-muted">{t('cabinet.topic.sources.empty')}</p>
              ) : (
                <ol className="mt-3 flex flex-col gap-3">
                  {sources.segments.map((seg) => (
                    <li
                      key={seg.segmentId}
                      className="rounded-[12px] border border-line p-3"
                      data-testid="topic-source"
                      data-kind={seg.sourceKind}
                    >
                      <p className="hint">
                        {seg.sourceKind === 'clarification'
                          ? t('cabinet.topic.sources.answer')
                          : t('cabinet.topic.sources.typed', { ordinal: seg.ordinal })}
                      </p>
                      <p className="mt-1 whitespace-pre-line break-words">
                        <bdi data-user-content="" lang={seg.language ?? topic.originalLanguage} dir="auto">
                          {seg.text}
                        </bdi>
                      </p>
                    </li>
                  ))}
                </ol>
              )}
            </>
          ) : null}
        </section>

        <section className="card p-5" aria-labelledby="topic-history-title" data-testid="topic-history">
          <h2 id="topic-history-title" className="text-lg font-bold">
            {t('cabinet.topic.history')}
          </h2>
          <ol className="mt-3 flex flex-col gap-2">
            {topic.transitions.map((tr) => {
              const to = stageKey(tr.toStage);
              return (
                <li
                  key={tr.revision}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-line p-3"
                  data-testid="topic-transition"
                  data-stage={tr.toStage}
                >
                  <span className="font-semibold">{to ? t(to as 'topic.stage.new') : tr.toStage}</span>
                  <span className="hint">
                    {tr.actorRole === 'system'
                      ? t('cabinet.topic.system')
                      : t(`common.roles.${tr.actorRole}` as 'common.roles.author')}
                  </span>
                  <time dateTime={tr.createdAt.toISOString()} className="hint">
                    {fmt.dateTime(tr.createdAt)}
                  </time>
                </li>
              );
            })}
          </ol>
        </section>

        <p className="hint" data-testid="topic-logged">
          {t('cabinet.topic.logged')}
        </p>
        <p>
          <Link href="/cabinet" className="btn btn-secondary">
            {t('cabinet.topic.back')}
          </Link>
        </p>
      </div>
    </>
  );
}
