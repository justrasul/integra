'use server';

import { revalidatePath } from 'next/cache';
import { redirect, unstable_rethrow } from 'next/navigation';
import { z } from 'zod';
import { errorState } from '@/app/_lib/action-errors';
import type { ActionState } from '@/app/_lib/action-state';
import { type FormIssue, FormValidationError } from '@/app/_lib/consent-form';
import { actionActor } from '@/app/_lib/session';
import { confirmRouting } from '@/modules/routing';
import { db } from '@/platform/db';
import { DomainError } from '@/platform/errors';

// Office → Routing (slice 1.4): the protocol office confirms the proposal or chooses another company,
// line, department and curator, and writes the English title and summary when the card is in another
// language. The routing module authorises topic.route, checks the revision the office saw, writes the
// canonical texts, routes through tema.route_topic and logs topic.routed or topic.rerouted, all in one
// transaction. The form names IDs only; the module refuses anything the office may not choose.

const optionalId = z.union([z.literal(''), z.uuid()]);

const routeSchema = z.object({
  topicId: z.uuid(),
  publicId: z.string().regex(/^T-\d{4}-\d{6}$/),
  revision: z.coerce.number().int().min(1),
  companyId: z.uuid(),
  businessLineId: optionalId,
  departmentId: optionalId,
  curatorId: optionalId,
  proposalId: optionalId,
  needTitle: z.enum(['0', '1']),
  needSummary: z.enum(['0', '1']),
  canonicalTitle: z.string(),
  canonicalSummary: z.string(),
});

const text = (form: FormData, name: string) => {
  const v = form.get(name);
  return typeof v === 'string' ? v : '';
};

function parseRouteForm(form: FormData) {
  const parsed = routeSchema.safeParse({
    topicId: text(form, 'topicId'),
    publicId: text(form, 'publicId'),
    revision: text(form, 'revision'),
    companyId: text(form, 'companyId'),
    businessLineId: text(form, 'businessLineId'),
    departmentId: text(form, 'departmentId'),
    curatorId: text(form, 'curatorId'),
    proposalId: text(form, 'proposalId'),
    needTitle: text(form, 'needTitle') || '0',
    needSummary: text(form, 'needSummary') || '0',
    canonicalTitle: text(form, 'canonicalTitle'),
    canonicalSummary: text(form, 'canonicalSummary'),
  });
  if (!parsed.success) {
    const field = String(parsed.error.issues[0]?.path[0] ?? '');
    if (field === 'companyId') throw new DomainError('errors.field.required', { field });
    throw new DomainError('errors.validation');
  }
  const d = parsed.data;
  const title = d.canonicalTitle.trim();
  const summary = d.canonicalSummary.trim();
  const issues: FormIssue[] = [];
  if (d.needTitle === '1' && title === '')
    issues.push({ path: 'canonicalTitle', code: 'errors.field.required', values: {} });
  if (d.needSummary === '1' && summary === '')
    issues.push({ path: 'canonicalSummary', code: 'errors.field.required', values: {} });
  const [first] = issues;
  if (first && issues.length === 1) throw new DomainError(first.code, { field: first.path });
  if (issues.length > 1) throw new FormValidationError(issues);
  const canonical =
    title !== '' || summary !== ''
      ? { ...(title !== '' ? { title } : {}), ...(summary !== '' ? { summary } : {}) }
      : undefined;
  return {
    publicId: d.publicId,
    input: {
      topicId: d.topicId,
      expectedRevision: d.revision,
      companyId: d.companyId,
      businessLineId: d.businessLineId || null,
      departmentId: d.departmentId || null,
      curatorId: d.curatorId || null,
      proposalId: d.proposalId || null,
      ...(canonical ? { canonical } : {}),
    },
  };
}

/** Route or reroute a topic; on success the office returns to the queue with a confirmation. */
export async function routeTopicAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  let target: string;
  try {
    const actor = await actionActor();
    const { publicId, input } = parseRouteForm(formData);
    const result = await confirmRouting(db(), actor, input);
    revalidatePath('/office/routing');
    revalidatePath(`/topics/${encodeURIComponent(publicId)}`);
    target = `/office/routing?routed=${encodeURIComponent(publicId)}&action=${result.action}`;
  } catch (err) {
    unstable_rethrow(err);
    return errorState(err, 'office.routing.route');
  }
  redirect(target);
}
