'use server';

import { revalidatePath } from 'next/cache';
import { unstable_rethrow } from 'next/navigation';
import { z } from 'zod';
import { errorState, okState } from '@/app/_lib/action-errors';
import type { ActionState } from '@/app/_lib/action-state';
import { type FormIssue, FormValidationError } from '@/app/_lib/consent-form';
import { actionActor } from '@/app/_lib/session';
import { type AssessmentSeen, decideTopic, declareConflict, escalateTopic } from '@/modules/pipeline';
import { db } from '@/platform/db';
import { DomainError } from '@/platform/errors';

// The decision drawer of the staff topic view (slice 1.4). Each action validates the form with Zod and
// calls the pipeline module, which authorises (topic.declare_conflict, topic.decide, topic.escalate in the
// decider role the topic's position leaves open), checks the revision the person saw and the
// declaration, moves the topic through the SQL functions and writes the audit entry in the same
// transaction. The forms carry IDs and codes; the comment is the decider's own words.

const COMMENT_MAX = 4000;

const text = (form: FormData, name: string) => {
  const v = form.get(name);
  return typeof v === 'string' ? v : '';
};

const base = z.object({
  topicId: z.uuid(),
  publicId: z.string().regex(/^T-\d{4}-\d{6}$/),
  revision: z.coerce.number().int().min(1),
});

function parseBase(form: FormData) {
  const parsed = base.safeParse({
    topicId: text(form, 'topicId'),
    publicId: text(form, 'publicId'),
    revision: text(form, 'revision'),
  });
  if (!parsed.success) throw new DomainError('errors.not_found');
  return parsed.data;
}

function topicPath(publicId: string) {
  return `/topics/${encodeURIComponent(publicId)}`;
}

/** What the drawer showed of the assessment. Scores arrive with the Tema-meter (slice 1.7). */
function assessmentSeen(form: FormData): AssessmentSeen {
  if (text(form, 'assessmentMode') !== 'not_ai_assessed')
    throw new DomainError('errors.decision.assessment_changed');
  return { mode: 'not_ai_assessed', scoreId: null, band: null, flags: [] };
}

function declarationOf(form: FormData): { declarationId: string } {
  const id = text(form, 'declarationId');
  if (!z.uuid().safeParse(id).success) throw new DomainError('errors.decision.declaration_required');
  return { declarationId: id };
}

const declareSchema = z.discriminatedUnion('hasConflict', [
  z.object({ hasConflict: z.literal('no') }),
  z.object({
    hasConflict: z.literal('yes'),
    relation: z.enum(['financial', 'family', 'employment', 'other']),
  }),
]);

/** The conflict step: "no conflict", or a conflict with its relation and an optional note. */
export async function declareConflictAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const actor = await actionActor();
    const b = parseBase(formData);
    const choice = text(formData, 'hasConflict');
    if (choice === '') throw new DomainError('errors.field.required', { field: 'hasConflict' });
    const parsed = declareSchema.safeParse({ hasConflict: choice, relation: text(formData, 'relation') });
    if (!parsed.success) throw new DomainError('errors.field.required', { field: 'relation' });
    const note = text(formData, 'note').trim();
    await declareConflict(db(), actor, {
      topicId: b.topicId,
      expectedRevision: b.revision,
      hasConflict: parsed.data.hasConflict === 'yes',
      relation: parsed.data.hasConflict === 'yes' ? parsed.data.relation : 'none',
      note: parsed.data.hasConflict === 'yes' && note !== '' ? note : null,
    });
    revalidatePath(topicPath(b.publicId));
    return okState(parsed.data.hasConflict === 'yes' ? 'conflict.declaredConflict' : 'conflict.declaredNone');
  } catch (err) {
    unstable_rethrow(err);
    return errorState(err, 'topics.declare');
  }
}

const decideSchema = z.object({ kind: z.enum(['take', 'rework', 'reject']) });

/** Take, return for rework or reject (the top executive's resolution of an escalation included). */
export async function decideAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const actor = await actionActor();
    const b = parseBase(formData);
    const parsed = decideSchema.safeParse({ kind: text(formData, 'kind') });
    if (!parsed.success) throw new DomainError('errors.validation');
    const kind = parsed.data.kind;
    const comment = text(formData, 'comment').trim();
    const reasonId = text(formData, 'reasonId');
    const issues: FormIssue[] = [];
    if (kind === 'reject' && reasonId === '')
      issues.push({ path: 'reasonId', code: 'errors.field.required', values: {} });
    else if (kind === 'reject' && !z.uuid().safeParse(reasonId).success)
      issues.push({ path: 'reasonId', code: 'errors.field.invalid_format', values: {} });
    if (kind !== 'take' && comment === '')
      issues.push({ path: 'comment', code: 'errors.field.required', values: {} });
    if (comment.length > COMMENT_MAX)
      issues.push({ path: 'comment', code: 'errors.field.too_long', values: { max: COMMENT_MAX } });
    const [first] = issues;
    if (first && issues.length === 1)
      throw new DomainError(first.code, { field: first.path, ...first.values });
    if (issues.length > 1) throw new FormValidationError(issues);
    await decideTopic(db(), actor, {
      topicId: b.topicId,
      expectedRevision: b.revision,
      kind,
      declaration: declarationOf(formData),
      assessmentSeen: assessmentSeen(formData),
      reasonId: kind === 'reject' ? reasonId : null,
      comment: comment === '' ? null : comment,
    });
    revalidatePath(topicPath(b.publicId));
    revalidatePath('/topics');
    return okState(`decision.done.${kind}`, { id: b.publicId });
  } catch (err) {
    unstable_rethrow(err);
    return errorState(err, 'topics.decide');
  }
}

/** The curator escalates the topic to the top executive, with optional words to them. */
export async function escalateAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const actor = await actionActor();
    const b = parseBase(formData);
    const comment = text(formData, 'comment').trim();
    if (comment.length > COMMENT_MAX)
      throw new DomainError('errors.field.too_long', { field: 'comment', max: COMMENT_MAX });
    await escalateTopic(db(), actor, {
      topicId: b.topicId,
      expectedRevision: b.revision,
      declaration: declarationOf(formData),
      assessmentSeen: assessmentSeen(formData),
      comment: comment === '' ? null : comment,
    });
    revalidatePath(topicPath(b.publicId));
    revalidatePath('/topics');
    return okState('decision.done.escalate', { id: b.publicId });
  } catch (err) {
    unstable_rethrow(err);
    return errorState(err, 'topics.escalate');
  }
}
