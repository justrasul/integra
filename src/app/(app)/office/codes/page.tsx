import type { Metadata } from 'next';
import { NextIntlClientProvider } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { localizedName, shortId } from '@/app/_lib/names';
import { guardedTitle } from '@/app/_lib/page-title';
import { requestFormat } from '@/app/_lib/request-format';
import { requirePageActor } from '@/app/_lib/session';
import { Forbidden } from '@/components/Forbidden';
import { PageHeader } from '@/components/PageHeader';
import {
  ACCESS_LIMITS,
  type AccessCodeStatus,
  type Actor,
  can,
  canInAnyCompany,
  effectiveRoles,
  listAccessCodes,
} from '@/modules/access';
import { dictionaries, getEffectiveSettings } from '@/modules/config';
import { listLocales, loadMessages } from '@/modules/i18n';
import { db } from '@/platform/db';
import { IssueCodeForm } from './IssueCodeForm';
import { RevokeButton } from './RevokeButton';

const allowed = (actor: Actor) =>
  canInAnyCompany(actor, 'access_code.list') || canInAnyCompany(actor, 'access_code.issue');

export async function generateMetadata(): Promise<Metadata> {
  return guardedTitle(allowed, async () => (await getTranslations('codes'))('title'));
}

const STATUS_BADGE: Record<AccessCodeStatus, string> = {
  active: 'badge-ok',
  used: 'badge-neutral',
  expired: 'badge-neutral',
  revoked: 'badge-bad',
  locked: 'badge-warn',
};

export default async function AccessCodesPage() {
  const actor = await requirePageActor('/office/codes');
  const mayList = canInAnyCompany(actor, 'access_code.list');
  const mayIssue = canInAnyCompany(actor, 'access_code.issue');
  if (!allowed(actor)) return <Forbidden />;

  const t = await getTranslations('codes');
  const fmt = await requestFormat();
  const [codes, companies, settings] = await Promise.all([
    mayList ? listAccessCodes(db(), actor, { limit: 200 }) : Promise.resolve([]),
    dictionaries.list(db(), actor, 'company', { includeInactive: true }),
    getEffectiveSettings(db()),
  ]);
  const companyName = new Map(companies.map((c) => [c.id, localizedName(c.name, fmt.locale)]));
  const issuable = companies.filter((c) => c.active && can(actor, 'access_code.issue', { companyId: c.id }));
  const maxLevel = Math.max(
    0,
    ...effectiveRoles(actor)
      .filter((r) => r.role === 'protocol_office' || r.role === 'curator')
      .map((r) => r.maxConfidentiality),
  );
  const now = Date.now();

  return (
    <NextIntlClientProvider messages={loadMessages(fmt.locale, ['common', 'errors', 'nav', 'codes'])}>
      <PageHeader title={t('title')} subtitle={t('subtitle')} />
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_26rem] xl:items-start">
        <section aria-labelledby="codes-list-title" className="flex min-w-0 flex-col gap-3">
          <h2 id="codes-list-title" className="text-lg font-bold">
            {t('list.title')}
          </h2>
          {!mayList ? null : codes.length === 0 ? (
            <p className="notice notice-info">{t('list.empty')}</p>
          ) : (
            <div className="table-wrap">
              <table className="table" data-testid="codes-table">
                <thead>
                  <tr>
                    <th scope="col">{t('list.columns.code')}</th>
                    <th scope="col">{t('list.columns.label')}</th>
                    <th scope="col">{t('list.columns.company')}</th>
                    <th scope="col">{t('list.columns.status')}</th>
                    <th scope="col">{t('list.columns.uses')}</th>
                    <th scope="col">{t('list.columns.expires')}</th>
                    <th scope="col">{t('list.columns.issuedBy')}</th>
                    <th scope="col">{t('list.columns.actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {codes.map((c) => {
                    const expired = c.expiresAt.getTime() <= now;
                    const revocable =
                      (c.status === 'active' || c.status === 'locked') &&
                      can(actor, 'access_code.revoke', { companyId: c.companyId, ownerId: c.issuedBy });
                    return (
                      <tr key={c.id} data-testid={`code-row-${c.hint}`}>
                        <td className="mono whitespace-nowrap">{t('hint', { hint: c.hint })}</td>
                        <td>
                          <bdi>{c.label}</bdi>
                        </td>
                        <td>
                          <bdi>{companyName.get(c.companyId) ?? shortId(c.companyId)}</bdi>
                        </td>
                        <td>
                          <span className={`badge ${STATUS_BADGE[c.status]}`} data-status={c.status}>
                            {t(`status.${c.status}`)}
                          </span>
                        </td>
                        <td className="whitespace-nowrap">
                          {t('uses', { used: c.useCount, max: c.maxUses })}
                        </td>
                        <td className="whitespace-nowrap">
                          {expired
                            ? t('expiredOn', { date: fmt.date(c.expiresAt) })
                            : t('expires', { date: fmt.date(c.expiresAt) })}
                        </td>
                        <td className="mono" title={c.issuedBy ?? undefined}>
                          {shortId(c.issuedBy)}
                        </td>
                        <td>{revocable ? <RevokeButton id={c.id} /> : null}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {mayIssue && issuable.length > 0 ? (
          <section className="card p-5" aria-labelledby="code-issue-title">
            <h2 id="code-issue-title" className="mb-4 text-lg font-bold">
              {t('issue.title')}
            </h2>
            <IssueCodeForm
              options={{
                companies: issuable.map((c) => ({
                  value: c.id,
                  label: `${localizedName(c.name, fmt.locale)} (${c.code})`,
                })),
                locales: listLocales()
                  .filter((l) => l.status !== 'pseudo')
                  .map((l) => ({ value: l.tag, label: l.nativeName })),
                maxLevel,
                defaultValidForDays: settings.content.accessCodes.validForDays,
                maxValidForDays: ACCESS_LIMITS.codeMaxValidForDays,
                maxUses: ACCESS_LIMITS.codeMaxUses,
                labelMaxLength: ACCESS_LIMITS.codeLabelMaxLength,
              }}
            />
          </section>
        ) : null}
      </div>
    </NextIntlClientProvider>
  );
}
