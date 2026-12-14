import type { Metadata } from 'next';
import { NextIntlClientProvider } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { shortId } from '@/app/_lib/names';
import { guardedTitle } from '@/app/_lib/page-title';
import { requestFormat } from '@/app/_lib/request-format';
import { requirePageActor } from '@/app/_lib/session';
import { Forbidden } from '@/components/Forbidden';
import { PageHeader } from '@/components/PageHeader';
import { type Actor, canInAnyCompany } from '@/modules/access';
import {
  AI_TASK_CODES,
  type AiSwitches,
  type DurationUnit,
  type EffectiveCalendar,
  foreignPathLocked,
  getAiSwitches,
  getEffectiveSettings,
  listSettingsVersions,
  NOTE_MAX_LENGTH,
  proposalFrom,
  type ReadableSettings,
  readEffectiveCalendar,
} from '@/modules/config';
import {
  formatDate,
  formatMoney,
  formatNumber,
  getLocaleInfo,
  isolateLtr,
  isSupportedLocale,
  loadMessages,
} from '@/modules/i18n';
import { db } from '@/platform/db';
import { ApproveButton } from './ApproveButton';
import { ProposeForm } from './ProposeForm';

const allowed = (actor: Actor) => canInAnyCompany(actor, 'config.read');

export async function generateMetadata(): Promise<Metadata> {
  return guardedTitle(allowed, async () => (await getTranslations('settings'))('title'));
}

const CRITERIA = [
  'strategic_fit',
  'economics',
  'resources_required',
  'preparation_maturity',
  'risk',
  'speed_to_money',
  'track_record',
] as const;

function isCriterion(code: string): code is (typeof CRITERIA)[number] {
  return (CRITERIA as readonly string[]).includes(code);
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-1 border-b border-line-soft py-2.5 last:border-b-0 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] sm:gap-4">
      <dt className="text-text-2">{label}</dt>
      <dd className="font-semibold">{children}</dd>
    </div>
  );
}

async function SettingsDocument({ content, locale }: { content: ReadableSettings; locale: string }) {
  const t = await getTranslations('settings.document');
  const to = await getTranslations('office');
  const ts = await getTranslations('office.settings.scoring');
  // A key that a stored version 1 document does not have: no score is computed until a version sets it.
  const orMissing = <T,>(value: T | undefined, show: (v: T) => ReactNode) =>
    value === undefined ? (
      <span className="badge badge-warn whitespace-normal" data-testid="setting-missing">
        {ts('missing')}
      </span>
    ) : (
      show(value)
    );
  const duration = (d: { value: number; unit: DurationUnit }) => to(`units.${d.unit}`, { count: d.value });
  const yesNo = (v: boolean) => (v ? t('yes') : t('no'));
  const weights = Object.entries(content.temaMeter.weights);
  return (
    <div className="flex flex-col gap-5" data-testid="settings-document">
      <dl>
        <Row label={t('timeZone')}>
          <bdi>{content.timeZone}</bdi>
        </Row>
        <Row label={t('defaultLocale')}>{content.defaultLocale}</Row>
      </dl>
      <section>
        <h3 className="font-display font-bold">{t('twoKeyRule.title')}</h3>
        <dl>
          <Row label={t('twoKeyRule.threshold')}>
            {formatMoney(content.twoKeyRule.thresholdMinor, content.twoKeyRule.currency, locale)}
          </Row>
          <Row label={t('twoKeyRule.explorationBudget')}>{yesNo(content.twoKeyRule.explorationBudget)}</Row>
        </dl>
      </section>
      <section>
        <h3 className="font-display font-bold">{t('temaMeter.title')}</h3>
        <p className="hint mt-1">{t('temaMeter.weightsHint')}</p>
        <dl>
          {weights.map(([code, weight]) => (
            <Row key={code} label={isCriterion(code) ? t(`criteria.${code}`) : code}>
              {formatNumber(weight, locale)}
              {code === 'track_record' && (
                // The product description gives two rules for this weight (docs/OWNER_DECISIONS.md,
                // open questions of 2026-12-12); say so instead of letting the number look settled.
                <p className="hint mt-1 font-normal" data-testid="track-record-pending">
                  {t('temaMeter.trackRecordPending')}
                </p>
              )}
            </Row>
          ))}
          <Row label={t('bands.flying')}>{formatNumber(content.temaMeter.bands.flying, locale)}</Row>
          <Row label={t('bands.workable')}>{formatNumber(content.temaMeter.bands.workable, locale)}</Row>
          <Row label={t('bands.raw')}>{formatNumber(content.temaMeter.bands.raw, locale)}</Row>
          <Row label={t('temaMeter.lowConfidenceThreshold')}>
            {formatNumber(content.temaMeter.lowConfidenceThreshold, locale)}
          </Row>
          <Row label={ts('runs')}>{orMissing(content.temaMeter.runs, (v) => formatNumber(v, locale))}</Row>
          <Row label={ts('minValidRuns')}>
            {orMissing(content.temaMeter.minValidRuns, (v) => formatNumber(v, locale))}
          </Row>
          <Row label={ts('rubricVersion')}>
            {orMissing(content.temaMeter.rubricVersion, (v) => (
              <bdi>{v}</bdi>
            ))}
          </Row>
          <Row label={ts('trackRecordNeutralLevel')}>
            {orMissing(content.temaMeter.trackRecordNeutralLevel, (v) => formatNumber(v, locale))}
          </Row>
        </dl>
      </section>
      <dl>
        <Row label={t('quietHours.title')}>
          {t('quietHours.range', { from: content.quietHours.from, to: content.quietHours.to })}
        </Row>
        <Row label={t('quietHours.weekendDigests')}>{yesNo(content.quietHours.weekendDigests)}</Row>
        <Row label={t('accessCodes.singleUse')}>{yesNo(content.accessCodes.singleUse)}</Row>
        <Row label={t('accessCodes.validFor', { days: content.accessCodes.validForDays })}>
          {to('units.calendar_days', { count: content.accessCodes.validForDays })}
        </Row>
        <Row label={t('deadlines.authorRework')}>{duration(content.deadlines.authorRework)}</Row>
        <Row label={t('deadlines.escalationResponse')}>{duration(content.deadlines.escalationResponse)}</Row>
        <Row label={t('deadlines.stuckWithoutUpdate')}>{duration(content.deadlines.stuckWithoutUpdate)}</Row>
      </dl>
    </div>
  );
}

/**
 * One collapsible settings section (native <details>, no JavaScript): the screen grows with every
 * slice, so on a phone only the open sections take room. A section whose values are drafts carries the
 * draft label in its header, where it stays visible while the section is closed.
 */
async function Section({
  id,
  title,
  draft,
  open = false,
  children,
}: {
  id: string;
  title: string;
  draft: boolean;
  open?: boolean;
  children: ReactNode;
}) {
  const t = await getTranslations('settings');
  return (
    <details className="card group min-w-0 p-5" open={open} data-testid={`settings-section-${id}`}>
      <summary className="flex min-h-11 cursor-pointer list-none flex-wrap items-center gap-2 [&::-webkit-details-marker]:hidden">
        <h2 className="text-lg font-bold">{title}</h2>
        {draft ? (
          <span className="badge badge-warn" data-testid={`settings-section-${id}-draft`}>
            {t('draftLabel')}
          </span>
        ) : null}
        <span aria-hidden="true" className="ms-auto text-xs transition-transform group-open:rotate-180">
          ▾
        </span>
      </summary>
      <div className="mt-3">{children}</div>
    </details>
  );
}

function OnOff({ on, testId, labels }: { on: boolean; testId: string; labels: { on: string; off: string } }) {
  return (
    <span
      className={`badge ${on ? 'badge-ok' : 'badge-neutral'}`}
      data-testid={testId}
      data-state={on ? 'on' : 'off'}
    >
      {on ? labels.on : labels.off}
    </span>
  );
}

/**
 * The AI switches in force: read from tema.ai_switches(), which counts only an approved holding-wide
 * version and combines every task with the main switch, so the screen never shows a proposal as if it
 * were in force.
 */
async function AiSection({ switches, draft }: { switches: AiSwitches; draft: boolean }) {
  const t = await getTranslations('office.settings.ai');
  const tp = await getTranslations('privacy');
  const labels = { on: t('on'), off: t('off') };
  return (
    <Section id="ai" title={t('title')} draft={draft} open>
      <p className="hint">{t('inForceHint')}</p>
      <div className="mt-3 flex flex-col gap-2">
        {switches.foreignPathEnabled ? (
          <p className="notice notice-warn" data-testid="settings-foreign-on">
            {t('foreignOn')}
          </p>
        ) : (
          <p className="notice notice-ok" data-testid="settings-nothing-abroad">
            {tp('nothingAbroad')}
          </p>
        )}
        {foreignPathLocked() ? (
          <p className="notice notice-info" data-testid="settings-no-live-eval">
            {t('noLiveEval')}
          </p>
        ) : null}
      </div>
      <dl className="mt-3">
        <Row label={t('enabled')}>
          <OnOff on={switches.aiEnabled} testId="ai-switch-enabled" labels={labels} />
        </Row>
        <Row label={t('foreignPath')}>
          <OnOff on={switches.foreignPathEnabled} testId="ai-switch-foreign-path" labels={labels} />
        </Row>
        <Row label={t('liveEvals')}>
          <OnOff on={switches.evalsLiveEnabled} testId="ai-switch-live-evals" labels={labels} />
        </Row>
      </dl>
      <h3 className="mt-4 font-display font-bold">{t('tasksTitle')}</h3>
      <dl>
        {AI_TASK_CODES.map((code) => (
          <Row key={code} label={t(`tasks.${code}`)}>
            <OnOff on={switches.tasks[code]} testId={`ai-task-${code}`} labels={labels} />
          </Row>
        ))}
      </dl>
    </Section>
  );
}

async function LimitsSection({
  content,
  locale,
  draft,
}: {
  content: ReadableSettings;
  locale: string;
  draft: boolean;
}) {
  const t = await getTranslations('office.settings.limits');
  const td = await getTranslations('settings.document');
  const { intake, storage, attachments, documents } = content;
  return (
    <Section id="limits" title={t('title')} draft={draft}>
      <dl>
        <Row label={t('maxClarifyingQuestions')}>{formatNumber(intake.maxClarifyingQuestions, locale)}</Row>
        <Row label={t('maxAudioSeconds')}>
          {intake.maxAudioSeconds === 0 ? t('noAudio') : t('seconds', { count: intake.maxAudioSeconds })}
        </Row>
        <Row label={t('acceptHigherLevelsManualOnly')}>
          {intake.acceptHigherLevelsManualOnly ? td('yes') : td('no')}
        </Row>
        <Row label={t('ocrMinCharsPerPage')}>{formatNumber(documents.ocrMinCharsPerPage, locale)}</Row>
        <Row label={t('orphanGraceHours')}>
          {storage.orphanGraceHours === null
            ? t('orphanGraceUnset')
            : t('hours', { count: storage.orphanGraceHours })}
        </Row>
        <Row label={t('rescanWindowDays')}>
          {attachments.rescanWindowDays === null
            ? t('rescanAll')
            : t('days', { count: attachments.rescanWindowDays })}
        </Row>
      </dl>
    </Section>
  );
}

async function RetentionSection({ content, draft }: { content: ReadableSettings; draft: boolean }) {
  const t = await getTranslations('office.retention');
  const days = (value: number | null, unset: string) =>
    value === null ? unset : t('days', { count: value });
  const audioUnset = content.retention.audioDays === null;
  return (
    <Section id="retention" title={t('title')} draft={draft} open={audioUnset}>
      {audioUnset ? (
        <p className="notice notice-warn mb-3" data-testid="settings-audio-retention-unset">
          {t('unset')}
        </p>
      ) : null}
      <dl>
        <Row label={t('audioDays')}>{days(content.retention.audioDays, t('legalPending'))}</Row>
        <Row label={t('transcriptDays')}>{days(content.retention.transcriptDays, t('keptUntilSet'))}</Row>
        <Row label={t('derivedTextDays')}>{days(content.retention.derivedTextDays, t('keptUntilSet'))}</Row>
        <Row label={t('abandonedSubmissionDays')}>
          {days(content.retention.abandonedSubmissionDays, t('keptUntilSet'))}
        </Row>
        <Row label={t('responseDays')}>
          {days(content.dataSubjectRequests.responseDays, t('legalPending'))}
        </Row>
      </dl>
    </Section>
  );
}

function localeName(tag: string): string {
  return isSupportedLocale(tag) ? getLocaleInfo(tag).nativeName : tag;
}

async function LanguagesSection({
  content,
  switches,
  draft,
}: {
  content: ReadableSettings;
  switches: AiSwitches;
  draft: boolean;
}) {
  const t = await getTranslations('office.settings.languages');
  const ta = await getTranslations('office.settings.ai');
  const td = await getTranslations('settings.document');
  const locales = content.languages.contentLocales;
  return (
    <Section id="languages" title={t('title')} draft={draft}>
      <dl>
        <Row label={t('contentLocales')}>
          {locales === undefined ? (
            <span className="badge badge-warn whitespace-normal">{t('notSet')}</span>
          ) : (
            <ul className="flex flex-wrap gap-2" data-testid="settings-content-locales">
              {locales.map((tag) => (
                <li key={tag} className="badge badge-neutral" lang={tag}>
                  {localeName(tag)}
                </li>
              ))}
            </ul>
          )}
        </Row>
        <Row label={t('machineTranslation')}>
          <OnOff
            on={switches.machineTranslationEnabled}
            testId="languages-machine-translation"
            labels={{ on: ta('on'), off: ta('off') }}
          />
        </Row>
        <Row label={t('requireHumanCanonicalSummary')}>
          {content.languages.requireHumanCanonicalSummary ? td('yes') : td('no')}
        </Row>
      </dl>
    </Section>
  );
}

/** A calendar date (YYYY-MM-DD) as the reader writes dates; the date has no time zone of its own. */
function calendarDate(date: string, locale: string): string {
  return formatDate(`${date}T00:00:00Z`, locale, 'UTC', 'medium');
}

async function CalendarSection({ calendar, locale }: { calendar: EffectiveCalendar | null; locale: string }) {
  const t = await getTranslations('office.calendar');
  const ts = await getTranslations('settings');
  if (!calendar) {
    return (
      <Section id="calendar" title={t('title')} draft={false}>
        <p className="hint" data-testid="settings-calendar-empty">
          {t('empty')}
        </p>
      </Section>
    );
  }
  const { content } = calendar;
  const dates = (items: { date: string; kind?: 'public_holiday' | 'transferred_day_off' }[]) =>
    items.length === 0 ? (
      t('none')
    ) : (
      <details>
        <summary className="cursor-pointer">{t('showDates', { count: items.length })}</summary>
        <ul className="mt-2 flex flex-col gap-1 font-normal">
          {items.map((d) => (
            <li key={d.date} className="flex flex-wrap items-center gap-2">
              <span>{calendarDate(d.date, locale)}</span>
              {d.kind ? <span className="badge badge-neutral">{t(`kind.${d.kind}`)}</span> : null}
            </li>
          ))}
        </ul>
      </details>
    );
  return (
    <Section id="calendar" title={t('title')} draft={calendar.status === 'draft'}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="badge badge-neutral">{t('version', { version: calendar.version })}</span>
        {calendar.status === 'approved' ? (
          <span className="badge badge-ok">{ts('status.inForce')}</span>
        ) : null}
      </div>
      <p className="hint mt-2">{t('timeZone', { timeZone: isolateLtr(calendar.timeZone) })}</p>
      <p className={`notice mt-3 ${content.source.kind === 'fictional' ? 'notice-warn' : 'notice-info'}`}>
        {content.source.kind === 'fictional'
          ? t('sourceFictional')
          : t('sourceOfficial', {
              date: content.source.checkedOn ? calendarDate(content.source.checkedOn, locale) : '—',
            })}
      </p>
      <dl className="mt-3">
        <Row label={t('weekend')}>
          {content.weekendDays.length === 0 ? (
            t('none')
          ) : (
            <ul className="flex flex-wrap gap-2">
              {content.weekendDays.map((day) => (
                <li key={day} className="badge badge-neutral">
                  {t('weekday', { day })}
                </li>
              ))}
            </ul>
          )}
        </Row>
        <Row label={t('daysOff')}>{dates(content.daysOff)}</Row>
        <Row label={t('workingDays')}>{dates(content.workingDays)}</Row>
      </dl>
    </Section>
  );
}

/** Effective settings (read-only, labelled draft until approved), versions, propose and approve. */
export default async function SettingsPage() {
  const actor = await requirePageActor('/office/settings');
  if (!allowed(actor)) return <Forbidden />;
  const t = await getTranslations('settings');
  const to = await getTranslations('office.settings');
  const fmt = await requestFormat();
  const [effective, versions, switches, calendar] = await Promise.all([
    getEffectiveSettings(db()),
    listSettingsVersions(db(), actor),
    getAiSwitches(db()),
    readEffectiveCalendar(db(), actor),
  ]);
  const upgraded = effective.stored.schemaVersion === 1;
  const draft = effective.status === 'draft';
  const mayPropose = canInAnyCompany(actor, 'config.propose');
  const mayApprove = canInAnyCompany(actor, 'config.approve');
  const newestApproved = Math.max(
    0,
    ...versions.filter((v) => v.status === 'approved').map((v) => v.version),
  );

  return (
    <NextIntlClientProvider messages={loadMessages(fmt.locale, ['common', 'errors', 'nav', 'settings'])}>
      <PageHeader
        title={t('title')}
        subtitle={t('note')}
        badge={
          <>
            <span className={`badge ${draft ? 'badge-warn' : 'badge-ok'}`} data-testid="settings-status">
              {draft ? t('status.draft') : t('status.inForce')}
            </span>
            <span className="badge badge-neutral" data-testid="settings-version">
              {t('version', { version: effective.version })}
            </span>
          </>
        }
      />
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] xl:items-start">
        <section className="card min-w-0 p-5" aria-labelledby="settings-document-title">
          <h2 id="settings-document-title" className="text-lg font-bold">
            {t('document.title')}
          </h2>
          {draft ? (
            <p className="notice notice-warn mt-3" data-testid="settings-draft-label">
              {t('draftLabel')}
            </p>
          ) : null}
          {upgraded ? (
            <p className="notice notice-info mt-3" data-testid="settings-upgraded">
              {to('upgraded', { version: effective.version })}
            </p>
          ) : null}
          <div className="mt-3">
            <SettingsDocument content={effective.content} locale={fmt.locale} />
          </div>
        </section>

        <div className="flex min-w-0 flex-col gap-6">
          <AiSection switches={switches} draft={draft} />
          <LimitsSection content={effective.content} locale={fmt.locale} draft={draft} />
          <RetentionSection content={effective.content} draft={draft} />
          <LanguagesSection content={effective.content} switches={switches} draft={draft} />
          <CalendarSection calendar={calendar} locale={fmt.locale} />

          <section className="card p-5" aria-labelledby="settings-versions-title">
            <h2 id="settings-versions-title" className="text-lg font-bold">
              {t('history.title')}
            </h2>
            <ol className="mt-3 flex flex-col gap-3" data-testid="settings-versions">
              {[...versions].reverse().map((v) => {
                const inForce = v.id === effective.versionId && !draft;
                const superseded = v.status === 'pending' && v.version < newestApproved;
                const label =
                  v.status === 'approved'
                    ? inForce
                      ? t('status.inForce')
                      : t('status.superseded')
                    : t('status.pending');
                return (
                  <li
                    key={v.id}
                    className="rounded-[12px] border border-line p-3"
                    data-testid={`settings-version-${v.version}`}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold">{t('version', { version: v.version })}</span>
                      <span
                        className={`badge ${v.status === 'approved' ? (inForce ? 'badge-ok' : 'badge-neutral') : 'badge-warn'}`}
                      >
                        {label}
                      </span>
                    </div>
                    {v.note ? (
                      <p className="mt-1 text-text-2">
                        <bdi>{v.note}</bdi>
                      </p>
                    ) : null}
                    <p className="hint mt-1">
                      {t('history.proposedBy', {
                        who: v.createdBy ? shortId(v.createdBy) : '—',
                        when: fmt.dateTime(v.createdAt),
                      })}
                    </p>
                    {v.approvedAt ? (
                      <p className="hint">
                        {t('history.approvedBy', {
                          who: v.approvedBy ? shortId(v.approvedBy) : '—',
                          when: fmt.dateTime(v.approvedAt),
                        })}
                      </p>
                    ) : null}
                    {v.status === 'pending' && mayApprove && !superseded ? (
                      <div className="mt-2">
                        <ApproveButton id={v.id} version={v.version} />
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ol>
          </section>

          {mayPropose ? (
            <section className="card p-5" aria-labelledby="settings-propose-title">
              <h2 id="settings-propose-title" className="text-lg font-bold">
                {t('propose.title')}
              </h2>
              <p className="notice notice-warn mt-3" data-testid="settings-propose-draft">
                {to('proposeDraft')}
              </p>
              {upgraded ? (
                <p className="hint mt-2" data-testid="settings-propose-from-v1">
                  {to('proposeFromV1', { version: effective.version })}
                </p>
              ) : null}
              <div className="mt-3" />
              <ProposeForm
                content={JSON.stringify(proposalFrom(effective.stored), null, 2)}
                noteMaxLength={NOTE_MAX_LENGTH}
              />
            </section>
          ) : null}
        </div>
      </div>
    </NextIntlClientProvider>
  );
}
