import type { Metadata } from 'next';
import Link from 'next/link';
import { NextIntlClientProvider } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { CREATE_FIELDS } from '@/app/_lib/dictionary-form';
import { requestFormat } from '@/app/_lib/request-format';
import { isRoleCode } from '@/app/_lib/roles';
import { requirePageActor } from '@/app/_lib/session';
import { Forbidden } from '@/components/Forbidden';
import { PageHeader } from '@/components/PageHeader';
import { can } from '@/modules/access';
import { DICTIONARY_KINDS, type DictionaryKind, dictionaries, isDictionaryKind } from '@/modules/config';
import { loadMessages } from '@/modules/i18n';
import { db } from '@/platform/db';
import { ActiveToggle } from './ActiveToggle';
import { DictionaryForm } from './DictionaryForm';
import { entryRow, KINDS_WITH_COMPANY, writePermission } from './display';
import { loadLookups } from './options';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('office');
  return { title: t('title') };
}

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function DictionariesPage({ searchParams }: { searchParams: SearchParams }) {
  const actor = await requirePageActor('/office/dictionaries');
  if (!can(actor, 'dictionary.read')) return <Forbidden />;
  const params = await searchParams;
  const kind: DictionaryKind = isDictionaryKind(params.kind) ? params.kind : 'company';
  const showInactive = params.inactive === '1';

  const t = await getTranslations('office');
  const tc = await getTranslations('common');
  const fmt = await requestFormat();
  const [entries, lookups] = await Promise.all([
    dictionaries.list(db(), actor, kind, { includeInactive: showInactive }),
    loadLookups(actor, fmt.locale, kind === 'sla'),
  ]);
  const canWrite = can(actor, writePermission(kind));
  const rows = entries.map((e) =>
    entryRow(kind, e, lookups, fmt.locale, {
      duration: (unit, count) =>
        unit === 'minutes' || unit === 'working_days' || unit === 'calendar_days'
          ? t(`units.${unit}`, { count })
          : String(count),
      role: (code) => (isRoleCode(code) ? tc(`roles.${code}`) : code),
      holdingWide: t('fields.holdingWide'),
    }),
  );
  const withCompany = KINDS_WITH_COMPANY.has(kind);
  const isSla = kind === 'sla';

  return (
    <NextIntlClientProvider messages={loadMessages(fmt.locale, ['common', 'errors', 'nav', 'office'])}>
      <PageHeader title={t('title')} subtitle={t('subtitle')} />

      <nav aria-label={t('title')} className="mb-4">
        <ul className="tabs">
          {DICTIONARY_KINDS.map((k) => (
            <li key={k}>
              <Link
                href={`/office/dictionaries?kind=${k}`}
                className="tab"
                aria-current={k === kind ? 'page' : undefined}
                data-testid={`dictionary-tab-${k}`}
              >
                {t(`kinds.${k}`)}
              </Link>
            </li>
          ))}
        </ul>
      </nav>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_26rem] xl:items-start">
        <section aria-labelledby="dictionary-list-title" className="flex min-w-0 flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 id="dictionary-list-title" className="text-lg font-bold">
              {t(`kinds.${kind}`)}
            </h2>
            <form method="get" className="flex items-center gap-2">
              <input type="hidden" name="kind" value={kind} />
              <label className="flex min-h-11 items-center gap-2">
                <input type="checkbox" name="inactive" value="1" defaultChecked={showInactive} />
                <span>{t('showInactive')}</span>
              </label>
              <button type="submit" className="btn btn-secondary btn-sm">
                {tc('actions.apply')}
              </button>
            </form>
          </div>

          {rows.length === 0 ? (
            <p className="notice notice-info">{t('empty')}</p>
          ) : (
            <div className="table-wrap">
              <table className="table" data-testid="dictionary-table" data-kind={kind}>
                <thead>
                  <tr>
                    <th scope="col">{isSla ? t('fields.stage') : t('columns.code')}</th>
                    <th scope="col">{isSla ? t('fields.duration') : t('columns.name')}</th>
                    {withCompany ? <th scope="col">{t('columns.company')}</th> : null}
                    <th scope="col">{t('columns.status')}</th>
                    <th scope="col">{t('columns.revision')}</th>
                    <th scope="col">{t('columns.updated')}</th>
                    <th scope="col">{t('columns.actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.id} data-testid={`dictionary-row-${isSla ? row.id : row.primary}`}>
                      <td className={isSla ? '' : 'mono'}>
                        <bdi>{row.primary}</bdi>
                      </td>
                      <td>
                        <bdi>{row.secondary}</bdi>
                      </td>
                      {withCompany ? (
                        <td>
                          <bdi>{row.company}</bdi>
                        </td>
                      ) : null}
                      <td>
                        <span className={`badge ${row.active ? 'badge-ok' : 'badge-neutral'}`}>
                          {row.active ? tc('state.active') : tc('state.inactive')}
                        </span>
                      </td>
                      <td className="mono">{row.revision}</td>
                      <td className="whitespace-nowrap">{fmt.dateTime(row.updatedAt)}</td>
                      <td>
                        <div className="flex flex-wrap items-start gap-2">
                          <Link
                            href={`/office/dictionaries/${kind}/${row.id}`}
                            className="btn btn-secondary btn-sm"
                            data-testid="dictionary-open"
                          >
                            {canWrite ? tc('actions.edit') : t('actions.history')}
                          </Link>
                          {canWrite ? (
                            <ActiveToggle
                              kind={kind}
                              id={row.id}
                              revision={row.revision}
                              active={row.active}
                              name={row.label}
                            />
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {canWrite ? (
          <section className="card p-5" aria-labelledby="dictionary-add-title">
            <h2 id="dictionary-add-title" className="mb-4 text-lg font-bold">
              {t('add', { kind })}
            </h2>
            <DictionaryForm
              mode="create"
              kind={kind}
              fields={CREATE_FIELDS[kind]}
              options={lookups.options}
            />
          </section>
        ) : null}
      </div>
    </NextIntlClientProvider>
  );
}
