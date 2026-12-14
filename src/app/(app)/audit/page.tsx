import type { Metadata } from 'next';
import Link from 'next/link';
import { NextIntlClientProvider } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { cellText, subjectTypeLabel } from '@/app/_lib/audit-labels';
import { localizedName, shortHash, shortId } from '@/app/_lib/names';
import { guardedTitle } from '@/app/_lib/page-title';
import { requestFormat } from '@/app/_lib/request-format';
import { isRoleCode } from '@/app/_lib/roles';
import { requirePageActor } from '@/app/_lib/session';
import { Forbidden } from '@/components/Forbidden';
import { PageHeader } from '@/components/PageHeader';
import { type Actor, can, canInAnyCompany } from '@/modules/access';
import { type AuditEntrySummary, listEntries, shortCode } from '@/modules/audit';
import { dictionaries } from '@/modules/config';
import { isMessageKey, loadMessages, t as translate } from '@/modules/i18n';
import { db } from '@/platform/db';
import { isUuid } from '@/platform/ids';
import { PrintButton } from './PrintButton';
import { VerifyPanel } from './VerifyPanel';

const allowed = (actor: Actor) => canInAnyCompany(actor, 'audit.read');

export async function generateMetadata(): Promise<Metadata> {
  return guardedTitle(allowed, async () => (await getTranslations('audit'))('title'));
}

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const PAGE_SIZE = 50;
/** How far back the screen looks for the latest check and checkpoint on the holding's chain. */
const STATUS_SCAN = 200;
const CURSOR = /^[1-9][0-9]{0,17}$/;

function param(value: string | string[] | undefined): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function hexRootHash(after: unknown): string | null {
  if (!after || typeof after !== 'object') return null;
  const value = (after as Record<string, unknown>).root_hash;
  return typeof value === 'string' && /^[0-9a-f]{64}$/i.test(value) ? value : null;
}

function verifiedOk(after: unknown): boolean | null {
  if (!after || typeof after !== 'object') return null;
  const value = (after as Record<string, unknown>).ok;
  return typeof value === 'boolean' ? value : null;
}

/**
 * The tamper-evident audit log: chain status per company, the latest check and checkpoint, "verify
 * now", and the entries newest first with their hash links. Viewing is itself recorded (reads lane).
 */
export default async function AuditPage({ searchParams }: { searchParams: SearchParams }) {
  const actor = await requirePageActor('/audit');
  if (!allowed(actor)) return <Forbidden />;
  const params = await searchParams;
  const t = await getTranslations('audit');
  const tc = await getTranslations('common');
  const fmt = await requestFormat();

  const companies = (await dictionaries.list(db(), actor, 'company', { includeInactive: true })).filter((c) =>
    can(actor, 'audit.read', { companyId: c.id }),
  );
  const names: Record<string, string> = Object.fromEntries(
    companies.map((c) => [c.id, localizedName(c.name, fmt.locale)]),
  );
  const holding = companies.find((c) => c.parentId === null) ?? null;

  const requested = param(params.company);
  const companyId = requested && isUuid(requested) && names[requested] ? requested : undefined;
  const before = param(params.before);
  const beforeSeq = companyId && before && CURSOR.test(before) ? before : undefined;
  const beforeIdParam = param(params.beforeId);
  const beforeId = !companyId && beforeIdParam && CURSOR.test(beforeIdParam) ? beforeIdParam : undefined;

  const [entries, heads, holdingRecent] = await Promise.all([
    listEntries(db(), actor, {
      limit: PAGE_SIZE,
      ...(companyId ? { companyId } : {}),
      ...(beforeSeq ? { beforeSeq } : {}),
      ...(beforeId ? { beforeId } : {}),
    }),
    Promise.all(
      companies.map(async (c) => ({
        company: c,
        head: (await listEntries(db(), actor, { companyId: c.id, limit: 1 }))[0] ?? null,
      })),
    ),
    holding ? listEntries(db(), actor, { companyId: holding.id, limit: STATUS_SCAN }) : Promise.resolve([]),
  ]);

  const lastCheck = holdingRecent.find((e) => e.action === 'audit.chain_verified') ?? null;
  const lastCheckOk = lastCheck ? verifiedOk(lastCheck.after) : null;
  const checkpointEntry = holdingRecent.find((e) => e.action === 'audit.checkpoint_created') ?? null;
  const checkpointRoot = checkpointEntry ? hexRootHash(checkpointEntry.after) : null;
  const checkpointCode = checkpointRoot ? shortCode(checkpointRoot) : null;

  const last = entries.at(-1);
  const olderHref = last
    ? companyId
      ? `/audit?company=${companyId}&before=${last.seq}`
      : `/audit?beforeId=${last.id}`
    : null;
  const firstPageHref = companyId ? `/audit?company=${companyId}` : '/audit';
  const onFirstPage = !beforeSeq && !beforeId;

  const actionLabel = (e: AuditEntrySummary) => {
    const key = `audit.actions.${e.action}`;
    return isMessageKey(key) ? translate(fmt.locale, key) : e.action;
  };
  const actorLabel = (e: AuditEntrySummary) =>
    e.actorId === null
      ? t('entry.system')
      : cellText(
          e.actorRole && isRoleCode(e.actorRole) ? tc(`roles.${e.actorRole}`) : e.actorRole,
          shortId(e.actorId),
        );
  const subjectLabel = (e: AuditEntrySummary) =>
    e.subjectType
      ? cellText(
          subjectTypeLabel(e.subjectType, isMessageKey, (key) => translate(fmt.locale, key)),
          shortId(e.subjectId),
        )
      : '—';

  return (
    <NextIntlClientProvider messages={loadMessages(fmt.locale, ['common', 'errors', 'nav', 'audit'])}>
      <PageHeader title={t('title')} subtitle={t('subtitle')} />

      {/* One shrinkable column below xl: the hash tables scroll inside their cards, not the page. */}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 xl:grid-cols-3 xl:items-start">
        <section className="card min-w-0 p-5 xl:col-span-2" aria-labelledby="chain-title">
          <h2 id="chain-title" className="text-lg font-bold">
            {t('chain.title')}
          </h2>
          <p className="mt-2" data-testid="audit-last-check">
            {lastCheck === null ? (
              <span className="badge badge-neutral">{t('chain.notChecked')}</span>
            ) : (
              <>
                <span className={`badge ${lastCheckOk ? 'badge-ok' : 'badge-bad'}`}>
                  {lastCheckOk ? t('chain.intact') : t('chain.broken')}
                </span>{' '}
                <span className="text-muted">
                  {t('chain.lastChecked', { when: fmt.dateTime(lastCheck.at) })}
                </span>
              </>
            )}
          </p>
          <div className="table-wrap mt-4">
            <table className="table" data-testid="audit-chains">
              <thead>
                <tr>
                  <th scope="col">{t('chain.company')}</th>
                  <th scope="col">{t('chain.records')}</th>
                  <th scope="col">{t('chain.lastRecord')}</th>
                  <th scope="col">{t('chain.head')}</th>
                </tr>
              </thead>
              <tbody>
                {heads.map(({ company, head }) => (
                  <tr key={company.id}>
                    <td>
                      <Link
                        href={`/audit?company=${company.id}`}
                        className="inline-flex min-h-11 items-center"
                      >
                        <bdi>{names[company.id]}</bdi>
                      </Link>
                    </td>
                    <td className="mono">{head ? head.seq : '0'}</td>
                    <td className="whitespace-nowrap">{head ? fmt.dateTime(head.at) : '—'}</td>
                    <td className="mono" title={head?.hash}>
                      {head ? shortHash(head.hash) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-4">
            <VerifyPanel companyId={companyId ?? null} companyNames={names} />
          </div>
        </section>

        <section
          className="card min-w-0 p-5"
          aria-labelledby="checkpoint-title"
          data-testid="audit-checkpoint"
        >
          <h2 id="checkpoint-title" className="text-lg font-bold">
            {t('checkpoint.last')}
          </h2>
          {checkpointCode && checkpointEntry ? (
            <>
              <p className="mt-2 text-muted">{fmt.dateTime(checkpointEntry.at)}</p>
              <p className="label mt-3">{t('checkpoint.shortCode')}</p>
              <p
                className="mono mt-1 rounded-[12px] bg-canvas p-3 text-center text-2xl font-semibold tracking-wider"
                dir="ltr"
                data-testid="audit-checkpoint-code"
              >
                {checkpointCode}
              </p>
              <p className="hint mt-2">{t('checkpoint.shortCodeHint')}</p>
              <div className="mt-3">
                <PrintButton />
              </div>
            </>
          ) : (
            <p className="mt-2 text-muted">{t('checkpoint.none')}</p>
          )}
          <p className="hint mt-4">{t('note')}</p>
        </section>
      </div>

      <section className="mt-6 flex flex-col gap-3" aria-labelledby="entries-title">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 id="entries-title" className="text-lg font-bold">
            {t('entries.title')}
          </h2>
          <form method="get" className="flex flex-wrap items-end gap-2" data-testid="audit-filter">
            <div className="field">
              <label htmlFor="audit-company" className="label">
                {t('chain.company')}
              </label>
              <select id="audit-company" name="company" defaultValue={companyId ?? ''} className="input">
                <option value="">{t('entries.allCompanies')}</option>
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {names[c.id]}
                  </option>
                ))}
              </select>
            </div>
            <button type="submit" className="btn btn-secondary">
              {tc('actions.apply')}
            </button>
          </form>
        </div>

        {entries.length === 0 ? (
          <p className="notice notice-info">{t('empty')}</p>
        ) : (
          <div className="table-wrap">
            <table className="table" data-testid="audit-entries">
              <thead>
                <tr>
                  <th scope="col">{t('columns.seq')}</th>
                  {companyId ? null : <th scope="col">{t('chain.company')}</th>}
                  <th scope="col">{t('columns.at')}</th>
                  <th scope="col">{t('columns.action')}</th>
                  <th scope="col">{t('columns.actor')}</th>
                  <th scope="col">{t('columns.subject')}</th>
                  <th scope="col">{t('columns.hash')}</th>
                  <th scope="col">{t('entry.prevHash')}</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((e) => (
                  <tr key={e.id} data-testid="audit-entry" data-action={e.action} data-seq={e.seq}>
                    <td className="mono">{e.seq}</td>
                    {companyId ? null : (
                      <td>
                        <bdi>{names[e.companyId] ?? shortId(e.companyId)}</bdi>
                      </td>
                    )}
                    <td className="whitespace-nowrap">{fmt.dateTime(e.at)}</td>
                    <td>{actionLabel(e)}</td>
                    <td className="whitespace-nowrap">{actorLabel(e)}</td>
                    <td className="mono">{subjectLabel(e)}</td>
                    <td className="mono" title={e.hash}>
                      {shortHash(e.hash)}
                    </td>
                    <td className="mono" title={e.prevHash}>
                      {e.seq === '1' ? (
                        shortHash(e.prevHash)
                      ) : (
                        <Link
                          href={`/audit?company=${e.companyId}&before=${e.seq}`}
                          className="inline-flex min-h-11 items-center"
                        >
                          {shortHash(e.prevHash)}
                        </Link>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <nav aria-label={tc('pagination.label')} className="flex flex-wrap gap-2">
          {onFirstPage ? null : (
            <Link href={firstPageHref} className="btn btn-secondary btn-sm" data-testid="audit-newest">
              {t('entries.newest')}
            </Link>
          )}
          {olderHref && entries.length === PAGE_SIZE ? (
            <Link href={olderHref} className="btn btn-secondary btn-sm" data-testid="audit-older">
              {tc('pagination.next')}
            </Link>
          ) : null}
        </nav>
      </section>
    </NextIntlClientProvider>
  );
}
