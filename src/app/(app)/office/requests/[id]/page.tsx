import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { NextIntlClientProvider } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { dsrDue } from '@/app/_lib/consent-view';
import { localizedName, shortId } from '@/app/_lib/names';
import { guardedTitle } from '@/app/_lib/page-title';
import { requestFormat } from '@/app/_lib/request-format';
import { requirePageActor } from '@/app/_lib/session';
import { Forbidden } from '@/components/Forbidden';
import { PageHeader } from '@/components/PageHeader';
import { type Actor, can, canInAnyCompany, type DsrSummary, ForbiddenError, getDsr } from '@/modules/access';
import { dictionaries } from '@/modules/config';
import { readDsrResponses } from '@/modules/content';
import { loadMessages } from '@/modules/i18n';
import { db } from '@/platform/db';
import { isDomainError } from '@/platform/errors';
import { isUuid } from '@/platform/ids';
import { DSR_STATUS_BADGE } from '../display';
import { CloseRequestButtons } from './CloseRequestButtons';

type Params = Promise<{ id: string }>;

const allowed = (actor: Actor) => canInAnyCompany(actor, 'dsr.read');

export async function generateMetadata(): Promise<Metadata> {
  return guardedTitle(allowed, async () => (await getTranslations('office.requests'))('detailTitle'));
}

/** One request of the register. Opening it records dsr.viewed (getDsr) before anything is shown. */
export default async function RequestPage({ params }: { params: Params }) {
  const { id } = await params;
  const actor = await requirePageActor(`/office/requests/${id}`);
  if (!allowed(actor)) return <Forbidden />;
  if (!isUuid(id)) notFound();

  let request: DsrSummary;
  try {
    request = await getDsr(db(), actor, id);
  } catch (err) {
    if (err instanceof ForbiddenError) return <Forbidden />;
    if (isDomainError(err) && err.code === 'errors.not_found') notFound();
    throw err;
  }

  const t = await getTranslations('office.requests');
  const td = await getTranslations('dsr');
  const fmt = await requestFormat();
  const [companies, allReasons, replies] = await Promise.all([
    dictionaries.list(db(), actor, 'company', { includeInactive: true }),
    dictionaries.list(db(), actor, 'rejection_reason', { includeInactive: true }),
    readDsrResponses(db(), actor, request.responseTextId ? [request.id] : []),
  ]);
  const company = companies.find((c) => c.id === request.companyId);
  // The reasons a refusal may use: active, visible to the person, and holding-wide or of the request's
  // own company. The database also accepts a reason of a parent company (TD004), but the person could not
  // read its name in Cabinet → Privacy (rejection_reasons_app_read follows memberships down, not up), so a
  // refusal would reach them without its reason; those are left out (plan, slice 1.4 note).
  const reasons = allReasons
    .filter(
      (r) => r.active && r.visibleToAuthor && (r.companyId === null || r.companyId === request.companyId),
    )
    .map((r) => ({ id: r.id, name: localizedName(r.name, fmt.locale) }));
  const refusalReason = request.refusalReasonId
    ? allReasons.find((r) => r.id === request.refusalReasonId)
    : undefined;
  const reply = replies.get(request.id) ?? null;
  const own = request.userId === actor.userId;
  const open = request.status === 'open';
  const mayHandle = can(actor, 'dsr.handle', { companyId: request.companyId });
  const due = dsrDue(request);

  return (
    <NextIntlClientProvider messages={loadMessages(fmt.locale, ['common', 'errors', 'nav', 'office'])}>
      <PageHeader
        title={td(`kind.${request.kind}`)}
        subtitle={t('detailTitle')}
        badge={
          <span
            className={`badge ${DSR_STATUS_BADGE[request.status]}`}
            data-testid="dsr-status"
            data-status={request.status}
          >
            {td(`status.${request.status}`)}
          </span>
        }
      />
      <div className="flex max-w-xl flex-col gap-4">
        <section className="card p-5" data-testid="dsr-detail">
          <dl className="grid grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-[10rem_1fr]">
            <dt className="text-muted">{t('company')}</dt>
            <dd>
              <bdi>{company ? localizedName(company.name, fmt.locale) : shortId(request.companyId)}</bdi>
            </dd>
            <dt className="text-muted">{t('fields.kind')}</dt>
            <dd>{td(`kind.${request.kind}`)}</dd>
            <dt className="text-muted">{t('fields.received')}</dt>
            <dd>{fmt.dateTime(request.receivedAt)}</dd>
            <dt className="text-muted">{t('fields.due')}</dt>
            <dd data-testid="dsr-due" data-due={due.kind}>
              {due.kind === 'automatic'
                ? td('answeredAutomatically')
                : due.kind === 'date'
                  ? fmt.date(due.at)
                  : request.dueAt
                    ? fmt.date(request.dueAt)
                    : td('dueNotSet')}
            </dd>
            {request.answeredAt ? (
              <>
                <dt className="text-muted">{t('fields.closed')}</dt>
                <dd>{fmt.dateTime(request.answeredAt)}</dd>
                <dt className="text-muted">{t('fields.closedBy')}</dt>
                <dd className="mono">{request.answeredBy ? shortId(request.answeredBy) : t('system')}</dd>
              </>
            ) : null}
            {refusalReason ? (
              <>
                <dt className="text-muted">{t('reason')}</dt>
                <dd data-testid="dsr-reason">
                  <bdi>{localizedName(refusalReason.name, fmt.locale)}</bdi>
                </dd>
              </>
            ) : null}
            {reply !== null ? (
              <>
                <dt className="text-muted">{t('reply')}</dt>
                <dd className="whitespace-pre-line" data-testid="dsr-reply">
                  <bdi data-user-content="">{reply}</bdi>
                </dd>
              </>
            ) : null}
          </dl>
          <p className="hint mt-3">
            {own
              ? t('requesterOwn', { id: shortId(request.userId) })
              : t('requester', { id: shortId(request.userId) })}
          </p>
        </section>

        <section className="card p-5" data-testid="dsr-actions">
          {!open ? (
            <p>{t('closedNote')}</p>
          ) : !mayHandle ? (
            <p>{t('readOnly')}</p>
          ) : own ? (
            <p data-testid="dsr-own">{t('ownRequest')}</p>
          ) : (
            <CloseRequestButtons id={request.id} reasons={reasons} />
          )}
        </section>

        <p className="hint" data-testid="dsr-logged">
          {t('logged')}
        </p>
        <p>
          <Link href={`/office/requests?company=${request.companyId}`} className="btn btn-secondary">
            {t('back')}
          </Link>
        </p>
      </div>
    </NextIntlClientProvider>
  );
}
