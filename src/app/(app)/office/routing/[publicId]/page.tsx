import type { Metadata } from 'next';
import Link from 'next/link';
import { NextIntlClientProvider } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { localizedName } from '@/app/_lib/names';
import { requestFormat } from '@/app/_lib/request-format';
import { requirePageActor } from '@/app/_lib/session';
import { topicIdFromParam } from '@/app/(app)/cabinet/display';
import {
  canonicalMissing,
  loadStaffTopic,
  routingOpen,
  staffCardValues,
  staffNames,
} from '@/app/(app)/topics/staff';
import { CardFieldList } from '@/components/CardFieldList';
import { Forbidden } from '@/components/Forbidden';
import { PageHeader } from '@/components/PageHeader';
import { ForbiddenError, staffDisplayNames } from '@/modules/access';
import { dictionaries } from '@/modules/config';
import { isolate, loadMessages } from '@/modules/i18n';
import { routingQueueCompanies } from '@/modules/pipeline';
import { getRoutingProposal, listRoutingCandidates, type RoutingCandidateView } from '@/modules/routing';
import { db } from '@/platform/db';
import { type CuratorOption, RoutingForm } from './RoutingForm';

type Params = Promise<{ publicId: string }>;
type Search = Promise<{ company?: string; line?: string }>;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { publicId } = await params;
  return { title: topicIdFromParam(publicId) ?? (await getTranslations('routing.form'))('title') };
}

/**
 * Routing one topic (slice 1.4): the system's proposal with its explanation rendered from rule codes,
 * the choice of company and line (a GET form, so the curators of that pair can be listed), then the
 * department, the curator and, for a card in another language, the English title and summary written by
 * a person. Opening it records topic.viewed (staff card) before the card is shown.
 */
export default async function RoutingTopicPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Search;
}) {
  const { publicId: raw } = await params;
  const actor = await requirePageActor(`/office/routing/${encodeURIComponent(raw)}`);
  if (routingQueueCompanies(actor).length === 0) return <Forbidden />;
  const loaded = await loadStaffTopic(actor, raw);
  if (loaded === 'forbidden') return <Forbidden />;
  const { topic } = loaded;
  if (!topic.rights.some((r) => r.action === 'topic.route')) return <Forbidden />;

  const t = await getTranslations();
  const fmt = await requestFormat();
  const names = await staffNames(actor, fmt.locale);
  const open = routingOpen(topic);
  const proposal = open ? await getRoutingProposal(db(), actor, topic.topicId) : null;
  const [companies, lines, departments] = await Promise.all([
    dictionaries.list(db(), actor, 'company', { includeInactive: false }),
    dictionaries.list(db(), actor, 'business_line', { includeInactive: false }),
    dictionaries.list(db(), actor, 'department', { includeInactive: false }),
  ]);

  // The company and line in force: the query string, else the proposal, else where the topic is now.
  const sp = await searchParams;
  const companyIds = new Set(companies.map((c) => c.id));
  const fallbackCompany = proposal?.companyId ?? topic.companyId;
  const companyId =
    sp.company && UUID_RE.test(sp.company) && companyIds.has(sp.company) ? sp.company : fallbackCompany;
  const companyLines = lines.filter((l) => l.companyId === companyId);
  const fromProposal = proposal && proposal.companyId === companyId ? proposal : null;
  const fromTopic = topic.routedAt && topic.companyId === companyId ? topic : null;
  const lineId =
    sp.line !== undefined
      ? (companyLines.find((l) => l.id === sp.line)?.id ?? null)
      : (fromProposal?.businessLineId ?? fromTopic?.businessLineId ?? null);
  const sameLine = (x: { businessLineId: string | null } | null) => x !== null && x.businessLineId === lineId;

  let candidates: RoutingCandidateView[] = [];
  let candidatesRefused = false;
  if (open) {
    try {
      candidates = await listRoutingCandidates(db(), actor, {
        companyId,
        businessLineId: lineId,
        level: topic.confidentiality,
      });
    } catch (err) {
      if (!(err instanceof ForbiddenError)) throw err;
      candidatesRefused = true;
    }
  }
  const people = await staffDisplayNames(
    db(),
    actor,
    [...candidates.map((c) => c.userId), proposal?.curatorId, topic.curatorId].filter(
      (id): id is string => typeof id === 'string',
    ),
  );
  const curators: CuratorOption[] = candidates.map((c) => ({
    id: c.userId,
    name: people.get(c.userId) ?? t('routing.form.unknownPerson'),
    defaultCurator: c.defaultCurator,
  }));
  const candidateIds = new Set(curators.map((c) => c.id));
  const preferred = [
    sameLine(fromProposal) ? fromProposal?.curatorId : null,
    sameLine(fromTopic) ? fromTopic?.curatorId : null,
    candidates.find((c) => c.defaultCurator)?.userId,
    candidates.length === 1 ? candidates[0]?.userId : null,
  ].find((id): id is string => typeof id === 'string' && candidateIds.has(id));
  const departmentOptions = departments
    .filter((d) => d.companyId === companyId)
    .map((d) => ({ id: d.id, name: localizedName(d.name, fmt.locale) }));
  const departmentId = fromProposal?.departmentId ?? fromTopic?.departmentId ?? null;
  const currentProposalId = proposal && proposal.revision === topic.revision ? proposal.proposalId : null;
  const ruleKey = (rule: string) => `routing.rule.${rule}` as 'routing.rule.company.from_card';
  const proposalCurator = proposal?.curatorId ? (people.get(proposal.curatorId) ?? null) : null;

  return (
    <NextIntlClientProvider messages={loadMessages(fmt.locale, ['common', 'errors', 'routing'])}>
      <PageHeader
        title={topic.publicId}
        subtitle={t(open === 'reroute' ? 'routing.form.rerouteTitle' : 'routing.form.title')}
      />
      <div
        className="flex max-w-2xl flex-col gap-4"
        data-testid="routing-topic-page"
        data-public-id={topic.publicId}
      >
        {topic.reroutingRequired ? (
          <p className="notice notice-warn" data-testid="routing-rerouting-required">
            {t('routing.reroutingRequired')}
          </p>
        ) : null}
        {!open ? (
          <p className="notice notice-info" data-testid="routing-closed">
            {t('routing.form.closed')}
          </p>
        ) : null}

        <section className="card p-5" aria-labelledby="routing-proposal-title" data-testid="routing-proposal">
          <h2 id="routing-proposal-title" className="text-lg font-bold">
            {t('routing.proposal.title')}
          </h2>
          {proposal ? (
            <>
              <dl className="mt-3 grid grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-[10rem_minmax(0,1fr)]">
                <dt className="text-muted">{t('routing.form.company')}</dt>
                <dd data-testid="routing-proposal-company" data-id={proposal.companyId}>
                  <bdi>{names.company(proposal.companyId)}</bdi>
                </dd>
                <dt className="text-muted">{t('routing.form.line')}</dt>
                <dd data-testid="routing-proposal-line" data-id={proposal.businessLineId ?? ''}>
                  {proposal.businessLineId ? (
                    <bdi>{names.line(proposal.businessLineId)}</bdi>
                  ) : (
                    t('routing.proposal.none')
                  )}
                </dd>
                <dt className="text-muted">{t('routing.form.curator')}</dt>
                <dd data-testid="routing-proposal-curator" data-id={proposal.curatorId ?? ''}>
                  {proposalCurator ? <bdi>{proposalCurator}</bdi> : t('routing.proposal.none')}
                </dd>
              </dl>
              <h3 className="mt-4 font-semibold">{t('routing.proposal.why')}</h3>
              <ul className="mt-2 list-disc ps-5" data-testid="routing-explanation">
                {proposal.explanation.rule_ids.map((rule) => (
                  <li key={rule} data-rule={rule}>
                    {t(ruleKey(rule))}
                  </li>
                ))}
                <li data-rule="candidates">
                  {t('routing.proposal.candidates', { count: proposal.explanation.candidates })}
                </li>
              </ul>
              <p className="hint mt-3">{t('routing.proposal.advice')}</p>
            </>
          ) : (
            <p className="mt-2 text-muted" data-testid="routing-no-proposal">
              {t('routing.proposal.empty')}
            </p>
          )}
        </section>

        <section className="card p-5" aria-labelledby="routing-card-title" data-testid="routing-card">
          <h2 id="routing-card-title" className="text-lg font-bold">
            {t('cabinet.topic.card')}
          </h2>
          <div className="mt-3">
            <CardFieldList
              locale={fmt.locale}
              contentLanguage={topic.originalLanguage}
              testIdPrefix="routing-field"
              values={staffCardValues(topic, names.company)}
            />
          </div>
        </section>

        {open ? (
          <section className="card p-5" aria-labelledby="routing-choice-title" data-testid="routing-choice">
            <h2 id="routing-choice-title" className="text-lg font-bold">
              {t('routing.form.where')}
            </h2>
            <form method="get" className="mt-3 flex flex-col gap-3" data-testid="routing-where">
              <div className="field">
                <label htmlFor="routing-company" className="label">
                  {t('routing.form.company')}
                </label>
                <select
                  id="routing-company"
                  name="company"
                  defaultValue={companyId}
                  className="input"
                  data-testid="routing-company"
                >
                  {companies.map((c) => (
                    <option key={c.id} value={c.id}>
                      {localizedName(c.name, fmt.locale)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="routing-line" className="label">
                  {t('routing.form.line')}
                </label>
                <select
                  id="routing-line"
                  name="line"
                  defaultValue={lineId ?? ''}
                  className="input"
                  aria-describedby="routing-line-hint"
                  data-testid="routing-line"
                >
                  <option value="">{t('routing.form.lineNone')}</option>
                  {companyLines.map((l) => (
                    <option key={l.id} value={l.id}>
                      {localizedName(l.name, fmt.locale)}
                    </option>
                  ))}
                </select>
                <p id="routing-line-hint" className="hint">
                  {t('routing.form.lineHint')}
                </p>
              </div>
              <button
                type="submit"
                className="btn btn-secondary self-start"
                data-testid="routing-show-curators"
              >
                {t('routing.form.showCurators')}
              </button>
            </form>
            <p className="mt-4 font-semibold" data-testid="routing-target">
              {t('routing.form.target', {
                company: isolate(names.company(companyId) ?? ''),
                line: lineId ? isolate(names.line(lineId) ?? '') : t('routing.form.lineNone'),
              })}
            </p>
            {candidatesRefused ? (
              <p className="notice notice-warn mt-3" role="alert" data-testid="routing-company-refused">
                {t('errors.routing.company_not_allowed')}
              </p>
            ) : (
              <div className="mt-3">
                <RoutingForm
                  topicId={topic.topicId}
                  publicId={topic.publicId}
                  revision={topic.revision}
                  companyId={companyId}
                  businessLineId={lineId}
                  proposalId={currentProposalId}
                  departments={departmentOptions}
                  departmentId={departmentOptions.some((d) => d.id === departmentId) ? departmentId : null}
                  curators={curators}
                  curatorId={preferred ?? null}
                  canonical={canonicalMissing(topic)}
                  reroute={open === 'reroute'}
                />
              </div>
            )}
          </section>
        ) : null}

        <p className="hint" data-testid="routing-topic-logged">
          {t('routing.form.logged')}
        </p>
        <p className="flex flex-wrap gap-2">
          <Link href="/office/routing" className="btn btn-secondary">
            {t('routing.form.back')}
          </Link>
          <Link href={`/topics/${encodeURIComponent(topic.publicId)}`} className="btn btn-secondary">
            {t('routing.form.openTopic')}
          </Link>
        </p>
      </div>
    </NextIntlClientProvider>
  );
}
