import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { NextIntlClientProvider } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { UPDATE_FIELDS } from '@/app/_lib/dictionary-form';
import { localizedName, shortId } from '@/app/_lib/names';
import { guardedTitle } from '@/app/_lib/page-title';
import { requestFormat } from '@/app/_lib/request-format';
import { requirePageActor } from '@/app/_lib/session';
import { Forbidden } from '@/components/Forbidden';
import { PageHeader } from '@/components/PageHeader';
import { type Actor, canInAnyCompany } from '@/modules/access';
import { type DictionaryEntry, type DurationUnit, dictionaries, isDictionaryKind } from '@/modules/config';
import { loadMessages } from '@/modules/i18n';
import { db } from '@/platform/db';
import { isDomainError } from '@/platform/errors';
import { isUuid } from '@/platform/ids';
import { formValues, writePermission } from '../../display';
import { loadLookups } from '../../options';
import { EntryEditor } from './EntryEditor';

type Params = Promise<{ kind: string; id: string }>;

const allowed = (actor: Actor) => canInAnyCompany(actor, 'dictionary.read');

export async function generateMetadata(): Promise<Metadata> {
  return guardedTitle(allowed, async () => (await getTranslations('office'))('title'));
}

function summary(
  entry: DictionaryEntry,
  locale: string,
  duration: (unit: DurationUnit, count: number) => string,
): string {
  if ('name' in entry) return localizedName(entry.name, locale);
  return duration(entry.durationUnit, entry.durationValue);
}

/** One dictionary entry: edit with the expected revision, deactivate or reactivate, and its history. */
export default async function DictionaryEntryPage({ params }: { params: Params }) {
  const { kind, id } = await params;
  const actor = await requirePageActor(`/office/dictionaries/${kind}/${id}`);
  if (!allowed(actor)) return <Forbidden />;
  if (!isDictionaryKind(kind) || !isUuid(id)) notFound();

  let entry: DictionaryEntry;
  try {
    entry = await dictionaries.get(db(), actor, kind, id);
  } catch (err) {
    if (isDomainError(err) && err.code === 'errors.not_found') notFound();
    throw err;
  }
  const t = await getTranslations('office');
  const tc = await getTranslations('common');
  const fmt = await requestFormat();
  const [revisions, lookups] = await Promise.all([
    dictionaries.listRevisions(db(), actor, kind, id),
    loadLookups(actor, fmt.locale, kind === 'sla'),
  ]);
  // A courtesy for the form; the server decides on the entry's company when it is saved.
  const canWrite = canInAnyCompany(actor, writePermission(kind));
  const title = 'name' in entry ? localizedName(entry.name, fmt.locale) : lookups.stageName(entry.stageId);

  return (
    <NextIntlClientProvider messages={loadMessages(fmt.locale, ['common', 'errors', 'nav', 'office'])}>
      <p className="mb-3">
        <Link
          href={`/office/dictionaries?kind=${kind}`}
          className="inline-flex min-h-11 items-center font-semibold"
          data-testid="entry-breadcrumb"
        >
          {t(`kinds.${kind}`)}
        </Link>
      </p>
      <PageHeader
        title={title}
        badge={
          <>
            <span className={`badge ${entry.active ? 'badge-ok' : 'badge-neutral'}`}>
              {entry.active ? tc('state.active') : tc('state.inactive')}
            </span>
            <span className="badge badge-neutral" data-testid="entry-revision">
              {t('revision', { revision: entry.revision })}
            </span>
            {kind === 'sla' ? (
              <span className="badge badge-warn" data-testid="sla-draft-badge">
                {t('sla.draftBadge')}
              </span>
            ) : null}
          </>
        }
        subtitle={'code' in entry ? entry.code : undefined}
      />

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_24rem] xl:items-start">
        {canWrite ? (
          <section className="card p-5" aria-labelledby="edit-title">
            <h2 id="edit-title" className="mb-4 text-lg font-bold">
              {t('editTitle', { kind })}
            </h2>
            <EntryEditor
              kind={kind}
              id={entry.id}
              revision={entry.revision}
              active={entry.active}
              name={title}
              fields={UPDATE_FIELDS[kind]}
              options={lookups.options}
              values={formValues(entry)}
            />
          </section>
        ) : null}

        <section className="card p-5" aria-labelledby="history-title" data-testid="entry-history">
          <h2 id="history-title" className="text-lg font-bold">
            {t('history.title')}
          </h2>
          {revisions.length === 0 ? (
            <p className="mt-3 text-muted">{t('history.empty')}</p>
          ) : (
            <ol className="mt-3 flex flex-col gap-3">
              {[...revisions].reverse().map((r) => (
                <li
                  key={r.id}
                  className="rounded-[12px] border border-line-soft p-3"
                  data-testid="entry-history-item"
                  data-revision={r.revision}
                >
                  <p className="font-semibold">
                    {t('history.entry', { revision: r.revision, when: fmt.dateTime(r.changedAt) })}
                  </p>
                  <p className="mt-1 text-text-2">
                    <bdi>{summary(r.state, fmt.locale, (unit, count) => t(`units.${unit}`, { count }))}</bdi>
                    {' · '}
                    {r.state.active ? tc('state.active') : tc('state.inactive')}
                  </p>
                  {r.changedBy ? (
                    <p className="hint mt-1">
                      <span title={r.changedBy}>{t('history.changedBy', { who: shortId(r.changedBy) })}</span>
                    </p>
                  ) : null}
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>
    </NextIntlClientProvider>
  );
}
