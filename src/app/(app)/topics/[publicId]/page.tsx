import type { Metadata } from 'next';
import Link from 'next/link';
import { NextIntlClientProvider } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { languageMessage } from '@/app/_lib/content-language';
import { localizedName } from '@/app/_lib/names';
import { requestFormat } from '@/app/_lib/request-format';
import { requirePageActor } from '@/app/_lib/session';
import { ASSESSMENT_BADGE, assessmentKey, stageKey, topicIdFromParam } from '@/app/(app)/cabinet/display';
import { companyChain } from '@/app/(app)/office/requests/display';
import { CardFieldList } from '@/components/CardFieldList';
import { Forbidden } from '@/components/Forbidden';
import { PageHeader } from '@/components/PageHeader';
import { dictionaries } from '@/modules/config';
import { isolate, isSupportedLocale, loadMessages, t as translate } from '@/modules/i18n';
import { getTopicSources } from '@/modules/intake';
import {
  type ConflictParty,
  decisionQueueCompanies,
  getConflictParties,
  getTopicAuthorIdentity,
  type StaffTopic,
} from '@/modules/pipeline';
import { db } from '@/platform/db';
import { isDomainError } from '@/platform/errors';
import { loadStaffTopic, routingOpen, staffCardValues, staffNames } from '../staff';
import { ConflictForm, DecisionForms, type PreviewLabels, type ReasonOption } from './DecisionForms';

type Params = Promise<{ publicId: string }>;
type Search = Promise<{ sources?: string; decide?: string; author?: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { publicId } = await params;
  return { title: topicIdFromParam(publicId) ?? (await getTranslations('decision'))('topicTitle') };
}

const has = (topic: StaffTopic, action: string) => topic.rights.some((r) => r.action === action);

/**
 * The staff topic view (slice 1.4): the topic as the protocol office, a curator, a department member,
 * the top executive or the auditor role reads it. The author is shown as a role and a company, never
 * who, except at the conflict step, which shows the parties under a "this view is logged" note and
 * records topic.parties_viewed. A decider declares a conflict of interest or "no conflict" first; then
 * takes, returns for rework, rejects (a dictionary reason visible to the author and a comment, with the
 * author's preview) or, as a curator, escalates. A declared conflict blocks the decisions. Opening the
 * page records topic.viewed (staff card) before anything is shown; Sources and the author's identity are
 * read and recorded on request only.
 */
export default async function StaffTopicPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Search;
}) {
  const { publicId: raw } = await params;
  const actor = await requirePageActor(`/topics/${encodeURIComponent(raw)}`);
  const loaded = await loadStaffTopic(actor, raw);
  if (loaded === 'forbidden') return <Forbidden />;
  const { topic } = loaded;
  const sp = await searchParams;

  const t = await getTranslations();
  const fmt = await requestFormat();
  const names = await staffNames(actor, fmt.locale);
  const path = `/topics/${encodeURIComponent(topic.publicId)}`;
  const sources = sp.sources === '1' ? await getTopicSources(db(), actor, topic.topicId) : null;
  const identity =
    sp.author === '1' && has(topic, 'topic.read_author_identity')
      ? await getTopicAuthorIdentity(db(), actor, topic.topicId)
      : null;

  const deciding = topic.decisionRoles.length > 0;
  const declaredNone = topic.ownDeclaration !== null && !topic.ownDeclaration.hasConflict;
  const showParties = deciding && !topic.conflictDeclared && !declaredNone && sp.decide === '1';
  let parties: ConflictParty[] | null = null;
  if (showParties) {
    try {
      parties = await getConflictParties(db(), actor, topic.topicId);
    } catch (err) {
      if (!(isDomainError(err) && err.code === 'errors.decision.not_open')) throw err;
    }
  }

  const allReasons = await dictionaries.list(db(), actor, 'rejection_reason', { includeInactive: true });
  const companies = await dictionaries.list(db(), actor, 'company', { includeInactive: true });
  const chain = companyChain(companies, topic.companyId);
  // The author reads the result in their interface language: the preview shows it in the author's
  // locale (tema.topic_author_locale), else in the card's language, else in English.
  const previewLocale =
    topic.authorLocale !== null && isSupportedLocale(topic.authorLocale)
      ? topic.authorLocale
      : isSupportedLocale(topic.originalLanguage)
        ? topic.originalLanguage
        : 'en';
  const reasons: ReasonOption[] = allReasons
    .filter((r) => r.active && r.visibleToAuthor && (r.companyId === null || chain.has(r.companyId)))
    .map((r) => ({
      id: r.id,
      name: localizedName(r.name, fmt.locale),
      authorName: localizedName(r.name, previewLocale),
    }));
  const preview: PreviewLabels = {
    lang: previewLocale,
    heading: translate(previewLocale, 'author.result.title'),
    outcome: translate(previewLocale, 'author.result.kind.reject'),
    reason: translate(previewLocale, 'author.result.reason'),
    comment: translate(previewLocale, 'author.result.comment'),
    empty: translate(previewLocale, 'author.result.notChosen'),
  };
  const reasonName = (id: string | null) => {
    const r = id ? allReasons.find((x) => x.id === id) : undefined;
    return r ? localizedName(r.name, fmt.locale) : null;
  };
  const stage = stageKey(topic.stage);
  const language = languageMessage(topic.originalLanguage);
  const route = has(topic, 'topic.route') ? routingOpen(topic) : null;
  const ref = { topicId: topic.topicId, publicId: topic.publicId, revision: topic.revision };

  return (
    <NextIntlClientProvider messages={loadMessages(fmt.locale, ['common', 'errors', 'conflict', 'decision'])}>
      <PageHeader title={topic.publicId} subtitle={t('decision.topicTitle')} />
      <div
        className="flex max-w-2xl flex-col gap-4"
        data-testid="staff-topic"
        data-public-id={topic.publicId}
      >
        <section className="card p-5" data-testid="staff-topic-facts">
          <dl className="grid grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-[12rem_minmax(0,1fr)]">
            <dt className="text-muted">{t('cabinet.topic.stage')}</dt>
            <dd className="flex flex-wrap items-center gap-2">
              <span
                className="font-semibold"
                data-testid="staff-topic-stage"
                data-stage={topic.stage}
                data-state={topic.state}
              >
                {stage ? t(stage as 'topic.stage.new') : t('topic.stage.other')}
              </span>
              {topic.state !== 'active' ? (
                <span className="badge badge-neutral" data-testid="staff-topic-state">
                  {t(`topic.state.${topic.state}`)}
                </span>
              ) : null}
              <span
                className={`badge ${ASSESSMENT_BADGE[topic.assessmentMode]}`}
                data-testid="staff-topic-assessment"
                data-mode={topic.assessmentMode}
              >
                {t(assessmentKey(topic.assessmentMode))}
              </span>
            </dd>
            <dt className="text-muted">{t('decision.author')}</dt>
            <dd data-testid="staff-topic-author" data-role={topic.author.roleCode}>
              {t(`author.role.${topic.author.roleCode}`)}
            </dd>
            <dt className="text-muted">{t('decision.authorCompany')}</dt>
            <dd data-testid="staff-topic-author-company">
              <bdi>{names.company(topic.author.companyId)}</bdi>
            </dd>
            <dt className="text-muted">{t('routing.form.company')}</dt>
            <dd>
              <bdi>{names.company(topic.companyId)}</bdi>
            </dd>
            <dt className="text-muted">{t('routing.form.line')}</dt>
            <dd>
              {topic.businessLineId ? (
                <bdi>{names.line(topic.businessLineId)}</bdi>
              ) : (
                t('routing.form.lineNone')
              )}
            </dd>
            {topic.departmentId ? (
              <>
                <dt className="text-muted">{t('routing.form.department')}</dt>
                <dd>
                  <bdi>{names.department(topic.departmentId)}</bdi>
                </dd>
              </>
            ) : null}
            <dt className="text-muted">{t('cabinet.topic.level')}</dt>
            <dd>
              {t(topic.confidentiality === 2 ? 'common.confidentiality.c2' : 'common.confidentiality.c1')}
            </dd>
            <dt className="text-muted">{t('cabinet.topic.language')}</dt>
            <dd>{t(language.key, language.values)}</dd>
            {topic.escalation ? (
              <>
                <dt className="text-muted">{t('escalation.label')}</dt>
                <dd data-testid="staff-topic-escalation">
                  {t('escalation.raised', { date: fmt.dateTime(topic.escalation.raisedAt) })}{' '}
                  {topic.escalation.dueAt
                    ? t('escalation.due', { date: fmt.dateTime(topic.escalation.dueAt) })
                    : t('escalation.noDue')}
                </dd>
              </>
            ) : null}
          </dl>
          {topic.reroutingRequired ? (
            <p className="notice notice-warn mt-3" data-testid="staff-topic-rerouting">
              {t('routing.reroutingRequired')}
            </p>
          ) : null}
        </section>

        <section className="card p-5" aria-labelledby="staff-card-title" data-testid="staff-topic-card">
          <h2 id="staff-card-title" className="text-lg font-bold">
            {t('cabinet.topic.card')}
          </h2>
          <div className="mt-3">
            <CardFieldList
              locale={fmt.locale}
              contentLanguage={topic.originalLanguage}
              testIdPrefix="staff-field"
              values={staffCardValues(topic, names.company)}
            />
          </div>
          {topic.canonical.title || topic.canonical.summary ? (
            <div className="mt-4 flex flex-col gap-2" data-testid="staff-topic-canonical" lang="en">
              <p className="badge badge-neutral self-start whitespace-normal">
                {t('content.label.humanCanonical')}
              </p>
              {topic.canonical.title ? (
                <p className="font-semibold" data-user-content="">
                  {topic.canonical.title.text}
                </p>
              ) : null}
              {topic.canonical.summary ? (
                <p className="whitespace-pre-line" data-user-content="">
                  {topic.canonical.summary.text}
                </p>
              ) : null}
            </div>
          ) : null}
          {topic.originalLanguage !== 'en' && !(topic.canonical.title && topic.canonical.summary) ? (
            // A resubmitted version that stayed with its curator has no English title and summary yet: the
            // protocol office writes them at routing only (slice 1.4 review; the step outside routing is
            // open for slice 1.14, docs/plans/stage-1.md).
            <p className="hint mt-3" data-testid="staff-topic-canonical-missing">
              {t('content.label.canonicalMissing')}
            </p>
          ) : null}
        </section>

        <section
          id="sources"
          className="card p-5"
          data-testid="staff-topic-sources"
          data-open={sources ? 'true' : 'false'}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-bold">{t('cabinet.topic.sources.title')}</h2>
            <Link
              href={sources ? path : `${path}?sources=1#sources`}
              className="btn btn-secondary btn-sm"
              data-testid="staff-topic-sources-toggle"
            >
              {sources ? t('cabinet.topic.sources.hide') : t('cabinet.topic.sources.show')}
            </Link>
          </div>
          {sources ? (
            <ol className="mt-3 flex flex-col gap-3">
              {sources.segments.map((seg) => (
                <li
                  key={seg.segmentId}
                  className="rounded-[12px] border border-line p-3"
                  data-testid="staff-topic-source"
                >
                  <p className="hint">
                    {seg.sourceKind === 'clarification'
                      ? t('decision.sourceAnswer')
                      : t('decision.sourceTyped', { ordinal: seg.ordinal })}
                  </p>
                  <p className="mt-1 whitespace-pre-line break-words">
                    <bdi data-user-content="" lang={seg.language ?? topic.originalLanguage} dir="auto">
                      {seg.text}
                    </bdi>
                  </p>
                </li>
              ))}
            </ol>
          ) : null}
        </section>

        {identity ? (
          <section className="card p-5" data-testid="staff-topic-identity">
            <h2 className="text-lg font-bold">{t('decision.identity.title')}</h2>
            <p className="hint">{t('decision.identity.logged')}</p>
            <p className="mt-2 font-semibold">
              <bdi>{identity.displayName ?? t('routing.form.unknownPerson')}</bdi>
            </p>
          </section>
        ) : null}

        {deciding ? (
          <section
            id="decision"
            className="card p-5"
            aria-labelledby="decision-title"
            data-testid="decision-drawer"
          >
            <h2 id="decision-title" className="text-lg font-bold">
              {topic.escalation && topic.decisionRoles.includes('top_executive')
                ? t('escalation.resolveTitle')
                : t('decision.title')}
            </h2>
            {topic.conflictDeclared ? (
              <p className="notice notice-warn mt-3" role="status" data-testid="decision-blocked">
                {t('conflict.blocked')}
              </p>
            ) : declaredNone && topic.ownDeclaration ? (
              <div className="mt-3 flex flex-col gap-3">
                <p className="notice notice-ok" data-testid="decision-declared-none">
                  {t('conflict.declaredNone')}
                </p>
                <DecisionForms
                  topic={ref}
                  declarationId={topic.ownDeclaration.declarationId}
                  assessmentMode={topic.assessmentMode}
                  canEscalate={topic.decisionRoles.includes('curator') && topic.escalation === null}
                  reasons={reasons}
                  preview={preview}
                />
              </div>
            ) : showParties ? (
              <div className="mt-3 flex flex-col gap-3">
                <div className="notice notice-info" data-testid="conflict-parties">
                  <p className="font-semibold" data-testid="conflict-logged">
                    {t('conflict.identity.logged')}
                  </p>
                  {parties && parties.length > 0 ? (
                    <ul className="mt-2 flex flex-col gap-1">
                      {parties.map((p) => (
                        <li key={`${p.party}-${p.userId}`} data-testid="conflict-party" data-party={p.party}>
                          {t('conflict.party', {
                            party: t(`conflict.parties.${p.party}`),
                            name: isolate(p.displayName),
                            company: p.companyId
                              ? isolate(names.company(p.companyId) ?? '')
                              : t('conflict.noCompany'),
                          })}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-2">{t('conflict.noParties')}</p>
                  )}
                </div>
                <ConflictForm topic={ref} />
              </div>
            ) : (
              <div className="mt-3 flex flex-col gap-2">
                <p className="hint">{t('decision.startHint')}</p>
                <Link
                  href={`${path}?decide=1#decision`}
                  className="btn btn-primary self-start"
                  data-testid="decision-start"
                >
                  {t('decision.start')}
                </Link>
              </div>
            )}
          </section>
        ) : null}

        <section
          className="card p-5"
          aria-labelledby="staff-decisions-title"
          data-testid="staff-topic-decisions"
        >
          <h2 id="staff-decisions-title" className="text-lg font-bold">
            {t('decision.history')}
          </h2>
          {topic.decisions.length === 0 ? (
            <p className="mt-2 text-muted">{t('decision.historyEmpty')}</p>
          ) : (
            <ol className="mt-3 flex flex-col gap-2">
              {topic.decisions.map((d) => (
                <li
                  key={d.decisionId}
                  className="flex flex-col gap-1 rounded-[12px] border border-line p-3"
                  data-testid="staff-topic-decision"
                  data-kind={d.kind}
                >
                  <span className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold">{t(`decision.kind.${d.kind}`)}</span>
                    <span className="hint">{t(`common.roles.${d.actorRole}`)}</span>
                    <time dateTime={d.decidedAt.toISOString()} className="hint">
                      {fmt.dateTime(d.decidedAt)}
                    </time>
                  </span>
                  {d.reasonId ? (
                    <span>
                      <span className="text-muted">{t('decision.reason')}:</span>{' '}
                      <bdi>{reasonName(d.reasonId)}</bdi>
                    </span>
                  ) : null}
                  {d.comment ? (
                    <p className="whitespace-pre-line break-words">
                      <bdi data-user-content="" lang={d.comment.locale} dir="auto">
                        {d.comment.text}
                      </bdi>
                    </p>
                  ) : null}
                </li>
              ))}
            </ol>
          )}
        </section>

        <section className="card p-5" aria-labelledby="staff-history-title" data-testid="staff-topic-history">
          <h2 id="staff-history-title" className="text-lg font-bold">
            {t('cabinet.topic.history')}
          </h2>
          <ol className="mt-3 flex flex-col gap-2">
            {topic.transitions.map((tr) => {
              const to = stageKey(tr.toStage);
              return (
                <li
                  key={tr.revision}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-line p-3"
                  data-testid="staff-topic-transition"
                  data-action={tr.action}
                >
                  <span className="font-semibold" data-stage={tr.toStage}>
                    {to ? t(to as 'topic.stage.new') : t('topic.stage.other')}
                  </span>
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

        <p className="hint" data-testid="staff-topic-logged">
          {t('decision.logged')}
        </p>
        <p className="flex flex-wrap gap-2">
          {route ? (
            <Link
              href={`/office/routing/${encodeURIComponent(topic.publicId)}`}
              className="btn btn-secondary"
              data-testid="staff-topic-route"
            >
              {route === 'reroute' ? t('routing.form.reroute') : t('routing.form.route')}
            </Link>
          ) : null}
          {has(topic, 'topic.read_log') ? (
            <Link href={`${path}/log`} className="btn btn-secondary" data-testid="staff-topic-log">
              {t('topic.log.open')}
            </Link>
          ) : null}
          {has(topic, 'topic.read_author_identity') && !identity ? (
            <Link
              href={`${path}?author=1`}
              className="btn btn-secondary"
              data-testid="staff-topic-identity-open"
            >
              {t('decision.identity.show')}
            </Link>
          ) : null}
          {decisionQueueCompanies(actor).length > 0 ? (
            <Link href="/topics" className="btn btn-secondary">
              {t('decision.back')}
            </Link>
          ) : null}
        </p>
      </div>
    </NextIntlClientProvider>
  );
}
