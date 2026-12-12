'use server';

import { revalidatePath } from 'next/cache';
import { unstable_rethrow } from 'next/navigation';
import { getLocale } from 'next-intl/server';
import { errorState } from '@/app/_lib/action-errors';
import type { ActionState } from '@/app/_lib/action-state';
import { requestFormat } from '@/app/_lib/request-format';
import { actionActor } from '@/app/_lib/session';
import { verifyNow } from '@/modules/audit';
import { t } from '@/modules/i18n';
import { isDomainError } from '@/platform/errors';
import { isUuid } from '@/platform/ids';
import { logger } from '@/platform/logger';

// "Verify now": the audit module runs the independent verifier over the auditor's read-only
// connection and records the outcome as audit.chain_verified, whatever the outcome.

export interface VerifyProblemView {
  kind: 'chain' | 'reads' | 'anchor' | 'witness' | 'other';
  code: string;
  companyId: string | null;
  ref: string | null;
}

export interface VerifyView {
  ok: boolean;
  verifiedAt: string;
  chains: number;
  entries: number;
  problemCount: number;
  problems: VerifyProblemView[];
  checkpoint: { shortCode: string; createdAt: string | null } | null;
}

function kindOf(code: string): VerifyProblemView['kind'] {
  const prefix = code.split('.')[0];
  return prefix === 'chain' || prefix === 'reads' || prefix === 'anchor' || prefix === 'witness'
    ? prefix
    : 'other';
}

export async function verifyNowAction(
  _prev: ActionState<VerifyView>,
  formData: FormData,
): Promise<ActionState<VerifyView>> {
  try {
    const actor = await actionActor();
    const company = formData.get('company');
    const companyId = typeof company === 'string' && isUuid(company) ? company : undefined;
    const { report } = await verifyNow(actor, companyId === undefined ? {} : { companyId });
    const fmt = await requestFormat();
    revalidatePath('/audit');
    const latest = report.anchors.latest;
    return {
      status: report.ok ? 'ok' : 'error',
      at: Date.now(),
      data: {
        ok: report.ok,
        verifiedAt: fmt.dateTime(report.verifiedAt),
        chains: report.chains.chains,
        entries: report.chains.entries,
        problemCount: report.problemCount,
        problems: report.problems.map((p) => ({
          kind: kindOf(p.code),
          code: p.code,
          companyId: p.companyId ?? null,
          ref: p.ref ?? null,
        })),
        checkpoint: latest
          ? {
              shortCode: latest.shortCode,
              createdAt: latest.createdAt ? fmt.dateTime(latest.createdAt) : null,
            }
          : null,
      },
    };
  } catch (err) {
    unstable_rethrow(err);
    if (isDomainError(err)) return errorState(err, 'audit.verify');
    // The verifier itself failed (e.g. its connection): say the check did not complete.
    logger.error({ err, component: 'web' }, 'verify now failed');
    return { status: 'error', at: Date.now(), message: t(await getLocale(), 'audit.verify.error') };
  }
}
