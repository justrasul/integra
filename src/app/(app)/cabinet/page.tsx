import type { Metadata } from 'next';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { hasAuthorRole } from '@/app/_lib/nav';
import { requestFormat } from '@/app/_lib/request-format';
import { requirePageActor } from '@/app/_lib/session';
import { Forbidden } from '@/components/Forbidden';
import { PageHeader } from '@/components/PageHeader';
import { listOwnOpenSubmissions } from '@/modules/intake';
import { listOwnTopics } from '@/modules/pipeline';
import { db } from '@/platform/db';
import { ASSESSMENT_BADGE, assessmentKey, stageKey } from './display';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('cabinet');
  return { title: t('title') };
}

/**
 * The author's cabinet (slice 1.3): their topics, newest first, each with its ID, stage and assessment,
 * and their unfinished submissions. Own records: the list writes no read event (listOwnTopics); the
 * topic page does.
 */
export default async function CabinetPage() {
  const actor = await requirePageActor('/cabinet');
  if (!hasAuthorRole(actor)) return <Forbidden />;
  const t = await getTranslations();
  const fmt = await requestFormat();
  const [topics, open] = await Promise.all([listOwnTopics(db(), actor), listOwnOpenSubmissions(db(), actor)]);

  return (
    <>
      <PageHeader title={t('cabinet.title')} subtitle={t('cabinet.subtitle')} />
      <div className="flex max-w-2xl flex-col gap-4">
        {topics.length === 0 ? (
          <p className="notice notice-info" data-testid="cabinet-empty">
            {t('cabinet.empty')}
          </p>
        ) : (
          <ul className="flex flex-col gap-3" data-testid="cabinet-topics">
            {topics.map((topic) => {
              const stage = stageKey(topic.stage);
              return (
                <li key={topic.topicId}>
                  <Link
                    href={`/cabinet/${encodeURIComponent(topic.publicId)}`}
                    className="card flex flex-col gap-2 p-4 text-text no-underline hover:border-ink-900 hover:text-text"
                    data-testid="cabinet-topic"
                    data-public-id={topic.publicId}
                    data-stage={topic.stage}
                  >
                    <span className="flex flex-wrap items-center justify-between gap-2">
                      <span className="mono font-semibold" data-testid="cabinet-topic-id">
                        {topic.publicId}
                      </span>
                      <time dateTime={topic.createdAt.toISOString()} className="hint">
                        {fmt.date(topic.createdAt)}
                      </time>
                    </span>
                    <span className="font-semibold">
                      {topic.title ? (
                        <bdi data-user-content="" lang={topic.originalLanguage} dir="auto">
                          {topic.title}
                        </bdi>
                      ) : (
                        <span className="text-muted">{t('cabinet.untitled')}</span>
                      )}
                    </span>
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="badge badge-neutral">
                        {stage ? t(stage as 'topic.stage.new') : t('topic.stage.other')}
                      </span>
                      <span className={`badge ${ASSESSMENT_BADGE[topic.assessmentMode]}`}>
                        {t(assessmentKey(topic.assessmentMode))}
                      </span>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}

        {open.length > 0 ? (
          <section className="card p-5" aria-labelledby="cabinet-open-title" data-testid="cabinet-open">
            <h2 id="cabinet-open-title" className="text-lg font-bold">
              {t('intake.entry.open')}
            </h2>
            <ul className="mt-3 flex flex-col gap-2">
              {open.map((s) => (
                <li
                  key={s.submissionId}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-line p-3"
                >
                  <span>
                    <span className="block font-semibold">
                      {t(`intake.entry.state.${s.state}` as 'intake.entry.state.draft')}
                    </span>
                    <span className="hint block">
                      {t('intake.entry.openStarted', { date: fmt.date(s.createdAt) })}
                    </span>
                  </span>
                  <Link href={`/submit/${s.submissionId}`} className="btn btn-secondary btn-sm">
                    {t('intake.entry.continue')}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <p>
          <Link href="/submit" className="btn btn-primary" data-testid="cabinet-submit">
            {t('nav.submit')}
          </Link>
        </p>
      </div>
    </>
  );
}
