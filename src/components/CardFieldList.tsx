import { getTranslations } from 'next-intl/server';
import { amountDisplay } from '@/app/_lib/amount-display';
import { formatDate } from '@/modules/i18n';

// A proposal card as a list of fields (slice 1.3): the author's card review before confirmation and the
// author's topic page after it. Labels come from the catalog (card.field.*); values are the author's
// own words (isolated with <bdi>, marked data-user-content, with the card's language in `lang` so the
// browser picks fonts, hyphenation and speech for it), dictionary names, or values formatted on the
// server in the reader's language. A field the rules or the author left empty says so; an amount that
// cannot be formatted says why, from the catalog (slice 1.3 review: it showed raw minor units).

export interface CardValues {
  title?: string | null;
  summary?: string | null;
  ask?: string | null;
  counterparty?: string | null;
  timeline_text?: string | null;
  author_brings?: string | null;
  /** The proposed company's dictionary name in the reader's language, or null. */
  company?: string | null;
  amount_minor?: string | null;
  currency?: string | null;
  timeline_date?: string | null;
}

type Row =
  | { key: string; kind: 'text'; value: string | null }
  | { key: string; kind: 'name'; value: string | null }
  | { key: string; kind: 'raw'; value: string | null }
  | { key: string; kind: 'note'; value: string }
  | { key: string; kind: 'date'; value: string | null; iso: string };

type Translate = Awaited<ReturnType<typeof getTranslations<'intake.card'>>>;

function amountRow(v: CardValues, locale: string, ti: Translate): Row {
  const key = 'amount_minor';
  const shown = amountDisplay(v.amount_minor, v.currency, locale);
  if (shown === null) return { key, kind: 'raw', value: null };
  if (shown.kind === 'money') return { key, kind: 'raw', value: shown.text };
  return { key, kind: 'note', value: ti(shown.key, shown.values) };
}

export async function CardFieldList({
  values,
  locale,
  contentLanguage,
  sources = {},
  testIdPrefix = 'card-field',
}: {
  values: CardValues;
  locale: string;
  /** The language of the author's words (the card's language), for `lang`; unset when not known yet. */
  contentLanguage?: string | null;
  /** Card field → the segments it was read from (a rule draft); shown as a "from your text" chip. */
  sources?: Record<string, readonly string[]>;
  testIdPrefix?: string;
}) {
  const t = await getTranslations('card.field');
  const ti = await getTranslations('intake.card');
  const rows: Row[] = [
    { key: 'title', kind: 'text', value: values.title ?? null },
    { key: 'summary', kind: 'text', value: values.summary ?? null },
    { key: 'ask', kind: 'text', value: values.ask ?? null },
    { key: 'proposed_company_id', kind: 'name', value: values.company ?? null },
    amountRow(values, locale, ti),
    values.timeline_date
      ? {
          key: 'timeline_date',
          kind: 'date',
          value: formatDate(`${values.timeline_date}T00:00:00Z`, locale, 'UTC', 'long'),
          iso: values.timeline_date,
        }
      : { key: 'timeline_date', kind: 'raw', value: null },
    { key: 'timeline_text', kind: 'text', value: values.timeline_text ?? null },
    { key: 'counterparty', kind: 'text', value: values.counterparty ?? null },
    { key: 'author_brings', kind: 'text', value: values.author_brings ?? null },
  ];
  return (
    <dl className="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-[12rem_minmax(0,1fr)]">
      {rows.map((row) => {
        const fromText = (sources[row.key]?.length ?? 0) > 0;
        return (
          <div key={row.key} className="contents" data-testid={`${testIdPrefix}-${row.key}`}>
            <dt className="text-muted">{t(row.key as 'title')}</dt>
            <dd className="min-w-0 break-words" data-empty={row.value === null ? 'true' : 'false'}>
              {row.value === null ? (
                <span className="text-muted">{ti('empty')}</span>
              ) : row.kind === 'date' ? (
                <time dateTime={row.iso}>{row.value}</time>
              ) : row.kind === 'raw' ? (
                <bdi className="mono" data-raw="">
                  {row.value}
                </bdi>
              ) : row.kind === 'note' ? (
                <span className="text-muted" data-note="">
                  {row.value}
                </span>
              ) : row.kind === 'name' ? (
                <bdi>{row.value}</bdi>
              ) : (
                <bdi
                  className="whitespace-pre-line"
                  data-user-content=""
                  lang={contentLanguage ?? undefined}
                  dir="auto"
                >
                  {row.value}
                </bdi>
              )}
              {fromText && row.value !== null ? (
                <span className="badge badge-neutral ms-2" data-testid={`${testIdPrefix}-${row.key}-source`}>
                  {ti('fromText')}
                </span>
              ) : null}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}
