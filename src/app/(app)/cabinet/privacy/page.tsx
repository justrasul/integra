import type { Metadata } from 'next';
import Link from 'next/link';
import { NextIntlClientProvider } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { aiReviewValue, crossBorderTickVisible, dsrDue, reacceptPath } from '@/app/_lib/consent-view';
import { nameIn } from '@/app/_lib/names';
import { requestFormat } from '@/app/_lib/request-format';
import { requirePageActor } from '@/app/_lib/session';
import { PageHeader } from '@/components/PageHeader';
import {
  consentDraftNotices,
  type DsrSummary,
  FILED_DSR_KINDS,
  getOwnConsents,
  listOwnDsr,
  liveConsents,
  needsReacceptance,
} from '@/modules/access';
import { getAiSwitches, rejectionReasonNames } from '@/modules/config';
import { readDsrResponses } from '@/modules/content';
import { loadMessages } from '@/modules/i18n';
import { db } from '@/platform/db';
import { ConsentButton } from './ConsentButton';
import { RequestForm } from './RequestForm';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('privacy');
  return { title: t('title') };
}

const PATH = '/cabinet/privacy';

const STATUS_BADGE: Record<DsrSummary['status'], string> = {
  open: 'badge-warn',
  answered: 'badge-ok',
  refused: 'badge-bad',
};

/**
 * Cabinet → Privacy (slice 1.2): the person's live choices at the current wording, the way to change
 * them, their own requests and a form to make one. Every change is a new consent row or a withdrawal,
 * audited in the same transaction by the access module. A withdrawal shows as a "withdrawal" request,
 * answered automatically.
 */
export default async function PrivacyPage() {
  const actor = await requirePageActor(PATH);
  const t = await getTranslations('privacy');
  const td = await getTranslations('dsr');
  const fmt = await requestFormat();
  const [live, own, requests, switches] = await Promise.all([
    liveConsents(db(), actor),
    getOwnConsents(db(), actor),
    listOwnDsr(db(), actor),
    getAiSwitches(db()),
  ]);
  // A refused request shows its reason (rejection-reasons dictionary) and the reply (slice 1.3).
  const [reasonNames, replies] = await Promise.all([
    rejectionReasonNames(
      db(),
      actor,
      requests.flatMap((r) => (r.refusalReasonId ? [r.refusalReasonId] : [])),
    ),
    readDsrResponses(
      db(),
      actor,
      requests.filter((r) => r.responseTextId !== null).map((r) => r.id),
    ),
  ]);
  const reaccept = needsReacceptance(live);
  const ai = aiReviewValue(live);
  // A personal-data consent of an older wording can still be withdrawn while its latest row is live.
  // An AI consent of an older wording is not used (the model route reads the current wording only).
  const personalDataWithdrawable = live.personalData || own.personalData === true;
  const aiWithdrawable = live.aiProcessing === 'granted';
  const tickVisible = crossBorderTickVisible(switches);

  return (
    <NextIntlClientProvider
      messages={loadMessages(fmt.locale, ['common', 'errors', 'nav', 'privacy', 'dsr'])}
    >
      <PageHeader title={t('title')} subtitle={t('subtitle')} />
      <div className="grid gap-4 lg:grid-cols-2 lg:items-start">
        <div className="flex min-w-0 flex-col gap-4">
          <section className="card p-5" aria-labelledby="privacy-consent-title" data-testid="privacy-consent">
            <h2 id="privacy-consent-title" className="text-lg font-bold">
              {t('consent.title')}
            </h2>
            <p
              className="mt-2 text-text-2"
              data-testid="privacy-consent-state"
              data-state={live.personalData ? 'given' : 'not-given'}
            >
              {live.personalData ? t('consent.given') : t('consent.notGiven')}
            </p>
            <p className="hint mt-1 mono">{t('consent.version', { version: live.textVersion })}</p>
            <div className="mt-4 flex flex-wrap gap-2">
              {reaccept ? (
                <Link href={reacceptPath(PATH)} className="btn btn-primary" data-testid="privacy-reaccept">
                  {t('consent.give')}
                </Link>
              ) : null}
              {personalDataWithdrawable ? (
                <ConsentButton
                  mode="withdraw"
                  purpose="personal_data"
                  label={t('consent.withdraw')}
                  confirm={t('consent.withdrawConfirm')}
                  testId="privacy-withdraw-personal"
                />
              ) : null}
            </div>
          </section>

          <section className="card p-5" aria-labelledby="privacy-ai-title" data-testid="privacy-ai">
            <h2 id="privacy-ai-title" className="text-lg font-bold">
              {t('ai.title')}
            </h2>
            <p className="mt-2 font-semibold" data-testid="privacy-ai-state" data-ai={ai}>
              {ai === 'on' ? t('ai.on') : ai === 'off' ? t('ai.off') : t('ai.notChosen')}
            </p>
            {!live.personalData ? <p className="hint mt-1">{t('ai.needsConsent')}</p> : null}
            <div className="mt-4 flex flex-col items-start gap-2">
              {aiWithdrawable ? (
                <>
                  <p className="hint">{t('ai.turnOffNote')}</p>
                  <ConsentButton
                    mode="withdraw"
                    purpose="ai_processing"
                    label={t('ai.turnOff')}
                    testId="privacy-ai-off"
                  />
                </>
              ) : !reaccept && ai === 'off' ? (
                <>
                  <AiGrantWording locale={fmt.locale} />
                  <ConsentButton
                    mode="grant"
                    purpose="ai_processing"
                    label={t('ai.turnOn')}
                    testId="privacy-ai-on"
                  />
                </>
              ) : null}
            </div>
          </section>

          <section className="card p-5" aria-labelledby="privacy-abroad-title" data-testid="privacy-abroad">
            <h2 id="privacy-abroad-title" className="text-lg font-bold">
              {t('crossBorder.title')}
            </h2>
            {live.crossBorderTransfer ? (
              <div className="mt-2 flex flex-col items-start gap-3">
                <p className="font-semibold">{t('crossBorder.allowed')}</p>
                <ConsentButton
                  mode="withdraw"
                  purpose="cross_border_transfer"
                  label={t('crossBorder.withdraw')}
                  testId="privacy-abroad-withdraw"
                />
              </div>
            ) : tickVisible && !reaccept ? (
              <div className="mt-2 flex flex-col items-start gap-3">
                <AbroadWording locale={fmt.locale} />
                <ConsentButton
                  mode="grant"
                  purpose="cross_border_transfer"
                  label={t('crossBorder.allow')}
                  testId="privacy-abroad-allow"
                />
              </div>
            ) : (
              <p className="notice notice-info mt-2" data-testid="privacy-nothing-abroad">
                {t('nothingAbroad')}
              </p>
            )}
          </section>
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          <section
            className="card p-5"
            aria-labelledby="privacy-requests-title"
            data-testid="privacy-requests"
          >
            <h2 id="privacy-requests-title" className="text-lg font-bold">
              {t('requests.title')}
            </h2>
            {requests.length === 0 ? (
              <p className="notice notice-info mt-2">{t('requests.empty')}</p>
            ) : (
              <ul className="mt-3 flex flex-col gap-3">
                {requests.map((r) => {
                  const due = dsrDue(r);
                  return (
                    <li
                      key={r.id}
                      className="rounded-[12px] border border-line p-3"
                      data-testid="own-request"
                      data-id={r.id}
                      data-kind={r.kind}
                      data-status={r.status}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold">{td(`kind.${r.kind}`)}</span>
                        <span className={`badge ${STATUS_BADGE[r.status]}`}>{td(`status.${r.status}`)}</span>
                      </div>
                      <p className="hint mt-1">{td('received', { date: fmt.date(r.receivedAt) })}</p>
                      <p className="hint" data-testid="own-request-due" data-due={due.kind}>
                        {due.kind === 'automatic'
                          ? td('answeredAutomatically')
                          : due.kind === 'not_set'
                            ? td('dueNotSet')
                            : due.kind === 'date'
                              ? td('due', { date: fmt.date(due.at) })
                              : due.at
                                ? td('closedOn', { date: fmt.date(due.at) })
                                : null}
                      </p>
                      {r.refusalReasonId && reasonNames.has(r.refusalReasonId) ? (
                        <p className="mt-2" data-testid="own-request-reason">
                          {t('requests.reason', {
                            reason: nameIn(reasonNames.get(r.refusalReasonId), fmt.locale),
                          })}
                        </p>
                      ) : r.status === 'refused' ? (
                        // A refusal always has a reason (slice 1.3 review): when its name cannot be
                        // read, the person still sees that one exists and where to ask for it.
                        <p className="mt-2" data-testid="own-request-reason" data-unavailable="">
                          {t('requests.reasonUnavailable')}
                        </p>
                      ) : null}
                      {replies.has(r.id) ? (
                        <div className="mt-2 rounded-[12px] bg-canvas p-3" data-testid="own-request-reply">
                          <p className="font-semibold">{t('requests.reply')}</p>
                          <p className="mt-1 whitespace-pre-line">
                            <bdi data-user-content="">{replies.get(r.id)}</bdi>
                          </p>
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section className="card p-5" aria-labelledby="privacy-file-title">
            <h2 id="privacy-file-title" className="text-lg font-bold">
              {t('requests.fileTitle')}
            </h2>
            <p className="hint mb-4 mt-1">{t('requests.fileIntro')}</p>
            <RequestForm kinds={FILED_DSR_KINDS} />
          </section>
        </div>
      </div>
    </NextIntlClientProvider>
  );
}

/**
 * The draft banners of the wording in force (consentDraftNotices), shown wherever a consent is given:
 * the consent screens and the two grant buttons below.
 */
async function DraftNotices({ locale, testId }: { locale: string; testId: string }) {
  const t = await getTranslations('auth');
  const notices = consentDraftNotices(locale);
  if (notices.length === 0) return null;
  return (
    <ul className="flex flex-col items-start gap-1.5" data-testid={testId}>
      {notices.map((notice) => (
        <li key={notice} className="badge badge-warn whitespace-normal" data-notice={notice}>
          {t(notice)}
        </li>
      ))}
    </ul>
  );
}

/**
 * What a person consents to when turning AI review on here: the AI notice and the AI choice, the same
 * texts as the consent screens (review of slice 1.2: the button alone recorded a grant the person had
 * not been shown).
 */
async function AiGrantWording({ locale }: { locale: string }) {
  const t = await getTranslations('auth');
  return (
    <div className="flex min-w-0 flex-col items-start gap-2" data-testid="privacy-ai-wording">
      <DraftNotices locale={locale} testId="privacy-ai-draft-notices" />
      <div className="rounded-[12px] bg-canvas p-3" data-testid="privacy-ai-notice">
        <p className="font-semibold">{t('ai.notice.title')}</p>
        <p className="mt-1 text-text-2" data-testid="privacy-ai-notice-body">
          {t('ai.notice.body')}
        </p>
        <p className="hint mt-1">{t('ai.notice.rights')}</p>
      </div>
      <p className="font-semibold" data-testid="privacy-ai-choice">
        {t('ai.choice.withAi')}
      </p>
    </div>
  );
}

/** The wording of the optional transfer abroad, the same text the consent screens show. */
async function AbroadWording({ locale }: { locale: string }) {
  const t = await getTranslations('auth.consent.v3');
  return (
    <>
      <DraftNotices locale={locale} testId="privacy-abroad-draft-notices" />
      <p className="text-text-2" data-testid="privacy-abroad-wording">
        {t('crossBorder')}
      </p>
    </>
  );
}
