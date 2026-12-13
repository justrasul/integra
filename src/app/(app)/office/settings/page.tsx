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
import { type Actor, can } from '@/modules/access';
import {
  type DurationUnit,
  getEffectiveSettings,
  listSettingsVersions,
  NOTE_MAX_LENGTH,
  proposalFrom,
  type ReadableSettings,
} from '@/modules/config';
import { formatMoney, formatNumber, loadMessages } from '@/modules/i18n';
import { db } from '@/platform/db';
import { ApproveButton } from './ApproveButton';
import { ProposeForm } from './ProposeForm';

const allowed = (actor: Actor) => can(actor, 'config.read');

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
        </dl>
      </section>
      <dl>
        <Row label={t('maxClarifyingQuestions')}>
          {formatNumber(content.intake.maxClarifyingQuestions, locale)}
        </Row>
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
        <Row label={t('audioRetention')}>
          {content.retention.audioDays === null
            ? t('notSet')
            : to('units.calendar_days', { count: content.retention.audioDays })}
        </Row>
      </dl>
    </div>
  );
}

/** Effective settings (read-only, labelled draft until approved), versions, propose and approve. */
export default async function SettingsPage() {
  const actor = await requirePageActor('/office/settings');
  if (!allowed(actor)) return <Forbidden />;
  const t = await getTranslations('settings');
  const fmt = await requestFormat();
  const [effective, versions] = await Promise.all([
    getEffectiveSettings(db()),
    listSettingsVersions(db(), actor),
  ]);
  const draft = effective.status === 'draft';
  const mayPropose = can(actor, 'config.propose');
  const mayApprove = can(actor, 'config.approve');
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
        <section className="card p-5" aria-labelledby="settings-document-title">
          <h2 id="settings-document-title" className="text-lg font-bold">
            {t('document.title')}
          </h2>
          {draft ? (
            <p className="notice notice-warn mt-3" data-testid="settings-draft-label">
              {t('draftLabel')}
            </p>
          ) : null}
          <div className="mt-3">
            <SettingsDocument content={effective.content} locale={fmt.locale} />
          </div>
        </section>

        <div className="flex flex-col gap-6">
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
              <h2 id="settings-propose-title" className="mb-3 text-lg font-bold">
                {t('propose.title')}
              </h2>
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
