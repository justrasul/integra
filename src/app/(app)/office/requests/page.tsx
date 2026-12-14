import type { Metadata } from 'next';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { dsrDue } from '@/app/_lib/consent-view';
import { localizedName, shortId } from '@/app/_lib/names';
import { guardedTitle } from '@/app/_lib/page-title';
import { requestFormat } from '@/app/_lib/request-format';
import { requirePageActor } from '@/app/_lib/session';
import { Forbidden } from '@/components/Forbidden';
import { PageHeader } from '@/components/PageHeader';
import { type Actor, canInAnyCompany, dsrRegisterCompanies, listDsrRegister } from '@/modules/access';
import { dictionaries, getEffectiveSettings } from '@/modules/config';
import { db } from '@/platform/db';
import { DSR_STATUS_BADGE, DSR_STATUSES, isDsrStatus } from './display';

const allowed = (actor: Actor) => canInAnyCompany(actor, 'dsr.read');

export async function generateMetadata(): Promise<Metadata> {
  return guardedTitle(allowed, async () => (await getTranslations('office.requests'))('title'));
}

type Search = Promise<{ company?: string; status?: string }>;

/**
 * Office → Requests (slice 1.2): the register of data-subject requests of one company and its
 * subsidiaries, for the protocol office (answers) and the auditor (reads). Opening the list records
 * dsr.register_viewed; opening a request records dsr.viewed. No due date is shown while the response
 * period is not set: it waits for the holding's lawyers (no invented numbers).
 */
export default async function RequestsPage({ searchParams }: { searchParams: Search }) {
  const actor = await requirePageActor('/office/requests');
  if (!allowed(actor)) return <Forbidden />;
  const companyIds = dsrRegisterCompanies(actor);
  if (companyIds.length === 0) return <Forbidden />;

  const { company: rawCompany, status: rawStatus } = await searchParams;
  const companyId = rawCompany && companyIds.includes(rawCompany) ? rawCompany : companyIds[0];
  if (!companyId) return <Forbidden />;
  const status = isDsrStatus(rawStatus) ? rawStatus : undefined;

  const t = await getTranslations('office.requests');
  const td = await getTranslations('dsr');
  const fmt = await requestFormat();
  const [requests, companies, settings] = await Promise.all([
    listDsrRegister(db(), actor, { companyId, ...(status ? { status } : {}), limit: 200 }),
    dictionaries.list(db(), actor, 'company', { includeInactive: true }),
    getEffectiveSettings(db()),
  ]);
  const companyName = new Map(companies.map((c) => [c.id, localizedName(c.name, fmt.locale)]));
  const responseDaysSet = settings.content.dataSubjectRequests.responseDays !== null;

  return (
    <>
      <PageHeader title={t('title')} subtitle={t('subtitle')} />
      <div className="flex max-w-3xl flex-col gap-4">
        {responseDaysSet ? null : (
          <div className="notice notice-warn" data-testid="dsr-due-not-set">
            <p className="font-semibold">{td('dueNotSet')}</p>
            <p className="mt-1">{t('dueNotSetNote')}</p>
          </div>
        )}
        <p className="hint" data-testid="dsr-logged">
          {t('logged')}
        </p>

        <form method="get" className="card flex flex-wrap items-end gap-3 p-4" data-testid="dsr-filter">
          {companyIds.length > 1 ? (
            <div className="field min-w-0 flex-1">
              <label htmlFor="dsr-company" className="label">
                {t('company')}
              </label>
              <select id="dsr-company" name="company" defaultValue={companyId} className="input">
                {companyIds.map((id) => (
                  <option key={id} value={id}>
                    {companyName.get(id) ?? shortId(id)}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <input type="hidden" name="company" value={companyId} />
          )}
          <div className="field min-w-0 flex-1">
            <label htmlFor="dsr-status" className="label">
              {t('statusFilter')}
            </label>
            <select
              id="dsr-status"
              name="status"
              defaultValue={status ?? ''}
              className="input"
              data-testid="dsr-status-filter"
            >
              <option value="">{t('all')}</option>
              {DSR_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {td(`status.${s}`)}
                </option>
              ))}
            </select>
          </div>
          <button type="submit" className="btn btn-secondary" data-testid="dsr-filter-submit">
            {t('show')}
          </button>
        </form>

        {requests.length === 0 ? (
          <p className="notice notice-info" data-testid="dsr-empty">
            {status ? t('emptyFiltered') : t('empty')}
          </p>
        ) : (
          <ul className="flex flex-col gap-3" data-testid="dsr-register">
            {requests.map((r) => {
              const due = dsrDue(r);
              return (
                <li key={r.id}>
                  <Link
                    href={`/office/requests/${r.id}`}
                    className="card flex flex-col gap-1.5 p-4 text-text no-underline hover:border-ink-900 hover:text-text"
                    data-testid="dsr-row"
                    data-kind={r.kind}
                    data-status={r.status}
                  >
                    <span className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold">{td(`kind.${r.kind}`)}</span>
                      <span className={`badge ${DSR_STATUS_BADGE[r.status]}`}>
                        {td(`status.${r.status}`)}
                      </span>
                    </span>
                    <span className="hint">
                      <bdi>{companyName.get(r.companyId) ?? shortId(r.companyId)}</bdi>
                    </span>
                    <span className="hint">
                      {r.userId === actor.userId
                        ? t('requesterOwn', { id: shortId(r.userId) })
                        : t('requester', { id: shortId(r.userId) })}
                    </span>
                    <span className="hint">{td('received', { date: fmt.date(r.receivedAt) })}</span>
                    <span className="hint" data-due={due.kind}>
                      {due.kind === 'automatic'
                        ? td('answeredAutomatically')
                        : due.kind === 'not_set'
                          ? td('dueNotSet')
                          : due.kind === 'date'
                            ? td('due', { date: fmt.date(due.at) })
                            : due.at
                              ? td('closedOn', { date: fmt.date(due.at) })
                              : null}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </>
  );
}
