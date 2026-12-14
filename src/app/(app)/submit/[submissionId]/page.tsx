import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { NextIntlClientProvider } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { reacceptPath } from '@/app/_lib/consent-view';
import { languageMessage, questionKey } from '@/app/_lib/content-language';
import { minorToDecimalInput } from '@/app/_lib/intake-form';
import { nameIn } from '@/app/_lib/names';
import { hasAuthorRole } from '@/app/_lib/nav';
import { requestFormat } from '@/app/_lib/request-format';
import { requirePageActor } from '@/app/_lib/session';
import { CardFieldList } from '@/components/CardFieldList';
import { Forbidden } from '@/components/Forbidden';
import { PageHeader } from '@/components/PageHeader';
import { ForbiddenError, liveConsents, needsReacceptance } from '@/modules/access';
import { currencyMinorDigits, loadMessages } from '@/modules/i18n';
import { getIntakeOptions, getOwnSubmission, type OwnSubmission } from '@/modules/intake';
import { listOwnTopics } from '@/modules/pipeline';
import { db } from '@/platform/db';
import { isDomainError } from '@/platform/errors';
import { isUuid } from '@/platform/ids';
import { AnswerForm, CardForm, ConfirmForm, LanguageForm, SkipForm, TextForm } from '../forms';
import { StepList } from '../StepList';

type Params = Promise<{ submissionId: string }>;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('intake.entry');
  return { title: t('title') };
}

function digitsOf(currency: string | null | undefined): number {
  if (!currency) return 2;
  try {
    return currencyMinorDigits(currency);
  } catch {
    return 2;
  }
}

/**
 * One submission of the author, at the step its state allows (slice 1.3): the text while it is a draft;
 * then the card review with the language chip, the clarifying questions, the card's edit form and the
 * confirmation. The same guard as the entry page runs first. A confirmed submission continues on its
 * topic's page in the cabinet.
 */
export default async function SubmissionPage({ params }: { params: Params }) {
  const { submissionId } = await params;
  const path = `/submit/${submissionId}`;
  const actor = await requirePageActor(path);
  if (!hasAuthorRole(actor)) return <Forbidden />;
  if (!isUuid(submissionId)) notFound();
  const live = await liveConsents(db(), actor);
  if (needsReacceptance(live)) redirect(reacceptPath(path));

  let own: OwnSubmission;
  try {
    own = await getOwnSubmission(db(), actor, submissionId);
  } catch (err) {
    if (err instanceof ForbiddenError) return <Forbidden />;
    if (isDomainError(err) && (err.code === 'errors.not_found' || err.code === 'errors.forbidden'))
      notFound();
    throw err;
  }
  if (own.state === 'confirmed' && own.topicId) {
    const topic = (await listOwnTopics(db(), actor)).find((x) => x.topicId === own.topicId);
    if (topic) redirect(`/cabinet/${encodeURIComponent(topic.publicId)}`);
  }
  if (own.state !== 'draft' && own.state !== 'processing' && !own.card) notFound();
  if (own.state === 'confirmed' || own.state === 'abandoned' || own.state === 'failed') notFound();

  const fmt = await requestFormat();
  const t = await getTranslations('intake');
  const tAll = await getTranslations();
  const tp = await getTranslations('privacy');
  const options = await getIntakeOptions(db(), actor);
  const companies = options.companies
    .filter((c) => c.parentId !== null)
    .map((c) => ({ id: c.companyId, name: nameIn(c.nameI18n, fmt.locale) }));
  const companyName = (id: string | null | undefined) =>
    id ? (companies.find((c) => c.id === id)?.name ?? null) : null;
  const languageLabel = (code: string) => {
    const m = languageMessage(code);
    return tAll(m.key, m.values);
  };
  const messages = loadMessages(fmt.locale, ['common', 'errors', 'nav', 'intake', 'card']);

  const manualOnly =
    own.manualOnly && own.confidentiality === 2 ? (
      <p className="notice notice-info" data-testid="submit-manual-only">
        {t('manualOnly')}
      </p>
    ) : null;
  const footer = (
    <p className="notice notice-info" data-testid="submit-nothing-abroad">
      {tp('nothingAbroad')}
    </p>
  );

  if (own.state === 'draft' || own.state === 'processing' || !own.card) {
    return (
      <NextIntlClientProvider messages={messages}>
        <PageHeader title={t('text.title')} subtitle={t('entry.intro')} />
        <div className="flex max-w-xl flex-col gap-4" data-testid="submit-step" data-state={own.state}>
          <StepList current="text" />
          {manualOnly}
          <section className="card p-5">
            {own.state === 'processing' ? (
              <p className="notice notice-info">{t('entry.state.processing')}</p>
            ) : (
              <TextForm submissionId={own.submissionId} />
            )}
          </section>
          {footer}
        </div>
      </NextIntlClientProvider>
    );
  }

  const card = own.card;
  const f = card.fields;
  const open = own.questions.filter((q) => !q.answered);
  const ready = own.state === 'awaiting_confirmation';
  const digits = digitsOf(f.currency);

  return (
    <NextIntlClientProvider messages={messages}>
      <PageHeader title={t('card.title')} subtitle={t('card.intro')} />
      <div className="flex max-w-2xl flex-col gap-4" data-testid="submit-step" data-state={own.state}>
        <StepList current={ready ? 'confirm' : 'card'} />
        {manualOnly}

        <section className="card p-5" aria-labelledby="card-review-title" data-testid="card-review">
          <h2 id="card-review-title" className="text-lg font-bold">
            {t('card.title')}
          </h2>
          <div className="mt-3">
            <p
              className={`badge ${card.language === null ? 'badge-warn' : 'badge-neutral'} whitespace-normal`}
              data-testid="language-chip"
              data-language={card.language ?? ''}
              data-source={card.languageSource ?? ''}
            >
              {card.language === null
                ? t('language.missing')
                : card.languageSource === 'author'
                  ? t('language.author', { language: languageLabel(card.language) })
                  : t('language.chip', { language: languageLabel(card.language) })}
            </p>
            <details className="mt-2" data-testid="language-change" open={card.language === null}>
              <summary className="btn btn-ghost btn-sm">{t('language.change')}</summary>
              <div className="mt-2">
                <LanguageForm
                  submissionId={own.submissionId}
                  revision={card.revision}
                  current={card.language}
                  locales={own.contentLocales.map((code) => ({ code, label: languageLabel(code) }))}
                />
              </div>
            </details>
          </div>
          <div className="mt-4">
            <CardFieldList
              locale={fmt.locale}
              contentLanguage={card.language}
              sources={card.fieldSources}
              values={{ ...f, company: companyName(f.proposed_company_id) }}
            />
          </div>
          <p className="mt-3 flex flex-wrap items-center gap-2" data-testid="card-level">
            <span className="text-muted">{tAll('card.field.confidentiality')}</span>
            <span className="badge badge-neutral">
              {tAll(own.confidentiality === 2 ? 'common.confidentiality.c2' : 'common.confidentiality.c1')}
            </span>
          </p>
        </section>

        {own.questions.length > 0 ? (
          <section className="card p-5" aria-labelledby="questions-title" data-testid="questions">
            <h2 id="questions-title" className="text-lg font-bold">
              {t('questions.title')}
            </h2>
            {open.length > 0 && !ready ? (
              <p className="hint mt-1">{t('questions.intro', { count: open.length })}</p>
            ) : null}
            <ol className="mt-3 flex flex-col gap-4">
              {own.questions.map((q) => (
                <li
                  key={q.questionId}
                  data-testid="question"
                  data-field={q.field}
                  data-answered={q.answered ? 'true' : 'false'}
                >
                  <label htmlFor={`question-${q.ordinal}`} className="label block">
                    {tAll(questionKey(q.questionKey) as 'intake.clarify.ask')}
                  </label>
                  {q.answered ? (
                    <span className="badge badge-ok mt-1">{t('questions.answered')}</span>
                  ) : ready ? null : (
                    <div className="mt-2">
                      <AnswerForm
                        submissionId={own.submissionId}
                        questionId={q.questionId}
                        inputId={`question-${q.ordinal}`}
                      />
                    </div>
                  )}
                </li>
              ))}
            </ol>
            {!ready && open.length > 0 ? (
              <div className="mt-4">
                <SkipForm submissionId={own.submissionId} />
              </div>
            ) : null}
          </section>
        ) : null}

        <details className="card p-5" data-testid="card-edit">
          <summary className="cursor-pointer font-bold">{t('card.edit')}</summary>
          <div className="mt-4">
            <CardForm
              submissionId={own.submissionId}
              revision={card.revision}
              companies={companies}
              values={{
                title: f.title ?? '',
                summary: f.summary ?? '',
                counterparty: f.counterparty ?? '',
                ask: f.ask ?? '',
                timeline_text: f.timeline_text ?? '',
                author_brings: f.author_brings ?? '',
                proposed_company_id: f.proposed_company_id ?? '',
                amount_minor: minorToDecimalInput(f.amount_minor, digits),
                currency: f.currency ?? '',
                timeline_date: f.timeline_date ?? '',
              }}
            />
          </div>
        </details>

        <section className="card p-5" aria-labelledby="confirm-title" data-testid="confirm">
          <h2 id="confirm-title" className="text-lg font-bold">
            {t('confirm.title')}
          </h2>
          <p className="mt-2 text-text-2">{ready ? t('confirm.intro') : t('confirm.answerFirst')}</p>
          {ready ? (
            <div className="mt-4">
              <ConfirmForm submissionId={own.submissionId} revision={card.revision} />
            </div>
          ) : null}
        </section>
        {footer}
      </div>
    </NextIntlClientProvider>
  );
}
