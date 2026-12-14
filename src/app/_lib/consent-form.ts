import { z } from 'zod';
import { FILED_DSR_KINDS, type FiledDsrKind } from '@/modules/access';
import { DomainError } from '@/platform/errors';
import { AI_REVIEW_FIELD, CROSS_BORDER_FIELD, PERSONAL_DATA_FIELD } from './join-form';

// Form input of the consent, privacy and request screens (slice 1.2), parsed with Zod before anything
// reaches a service. Each parser returns the typed input or throws a DomainError that names the form
// control, so the screen puts the message next to it. The services check everything again; these
// parsers only make sure that a malformed or missing value is refused with a field message, not
// passed on.

interface FormValues {
  get(name: string): unknown;
}

/** One problem of a form, on the control it belongs to (read by describeError through `issues`). */
export interface FormIssue {
  path: string;
  code: string;
  values: Record<string, string | number>;
}

/** Several problems of one form at once, so the person fixes them in one go. */
export class FormValidationError extends DomainError {
  constructor(public readonly issues: FormIssue[]) {
    super('errors.validation');
    this.name = 'FormValidationError';
  }
}

const checkbox = z.literal('on').optional();
const aiReview = z.enum(['ai', 'no-ai']).optional();

export interface ReacceptInput {
  /** Always true: the re-acceptance screen cannot be sent without the personal-data consent. */
  personalData: true;
  /** true: with AI; false: without AI. Neither option is preselected, so a missing choice is refused. */
  aiProcessing: boolean;
  /** The optional cross-border tick, offered only while the foreign path is on. */
  crossBorderTransfer: boolean;
}

function value(form: FormValues, name: string): string | undefined {
  const v = form.get(name);
  return typeof v === 'string' ? v : undefined;
}

/**
 * The re-acceptance form: the personal-data tick (required), the AI choice (required, neither
 * preselected) and the optional cross-border tick. The two required controls are reported together.
 */
export function parseReacceptForm(form: FormValues): ReacceptInput {
  // Each control is parsed on its own, so a malformed value is reported on its control only.
  const personalData = checkbox.safeParse(value(form, PERSONAL_DATA_FIELD));
  const ai = aiReview.safeParse(value(form, AI_REVIEW_FIELD));
  const crossBorder = checkbox.safeParse(value(form, CROSS_BORDER_FIELD));
  const issues: FormIssue[] = [];
  if (!personalData.success || personalData.data !== 'on') {
    issues.push({ path: 'consents', code: 'errors.access.consent_required', values: {} });
  }
  if (!ai.success || ai.data === undefined) {
    issues.push({ path: 'aiProcessing', code: 'errors.access.ai_choice_required', values: {} });
  }
  if (!crossBorder.success) {
    issues.push({ path: 'crossBorder', code: 'errors.field.invalid_format', values: {} });
  }
  const [first] = issues;
  if (first && issues.length === 1) throw new DomainError(first.code, { field: first.path });
  if (issues.length > 1 || !ai.success || !crossBorder.success) throw new FormValidationError(issues);
  return {
    personalData: true,
    aiProcessing: ai.data === 'ai',
    crossBorderTransfer: crossBorder.data === 'on',
  };
}

const purposeSchema = z.object({
  purpose: z.enum(['personal_data', 'ai_processing', 'cross_border_transfer']),
});

export type WithdrawPurpose = z.infer<typeof purposeSchema>['purpose'];

/** Cabinet → Privacy, "withdraw": which consent. */
export function parseWithdrawForm(form: FormValues): { purpose: WithdrawPurpose } {
  const parsed = purposeSchema.safeParse({ purpose: value(form, 'purpose') });
  if (!parsed.success) throw new DomainError('errors.field.invalid_format', { field: 'purpose' });
  return parsed.data;
}

const grantSchema = z.object({ purpose: z.enum(['ai_processing', 'cross_border_transfer']) });

export type GrantPurpose = z.infer<typeof grantSchema>['purpose'];

/** Cabinet → Privacy, "turn AI review on" or "allow the transfer abroad": which consent. */
export function parseGrantForm(form: FormValues): { purpose: GrantPurpose } {
  const parsed = grantSchema.safeParse({ purpose: value(form, 'purpose') });
  if (!parsed.success) throw new DomainError('errors.field.invalid_format', { field: 'purpose' });
  return parsed.data;
}

const dsrSchema = z.object({ kind: z.enum(FILED_DSR_KINDS) });

/** Cabinet → Privacy, "make a request": the kind (withdrawal is not filed here: it comes with a withdrawal). */
export function parseDsrForm(form: FormValues): { kind: FiledDsrKind } {
  const raw = value(form, 'kind');
  if (raw === undefined || raw === '') throw new DomainError('errors.field.required', { field: 'kind' });
  const parsed = dsrSchema.safeParse({ kind: raw });
  if (!parsed.success) throw new DomainError('errors.field.invalid_format', { field: 'kind' });
  return parsed.data;
}

const closeSchema = z.object({ id: z.uuid(), outcome: z.enum(['answered', 'refused']) });

/** Office → Requests, answer or refuse: an unknown id reads as "not found", as the service says. */
export function parseCloseDsrForm(form: FormValues): { id: string; outcome: 'answered' | 'refused' } {
  const parsed = closeSchema.safeParse({ id: value(form, 'id'), outcome: value(form, 'outcome') });
  if (!parsed.success) {
    if (parsed.error.issues.some((i) => i.path[0] === 'id')) throw new DomainError('errors.not_found');
    throw new DomainError('errors.field.invalid_format', { field: 'outcome' });
  }
  return parsed.data;
}

const refuseSchema = z.object({ id: z.uuid(), reasonId: z.uuid() });

/**
 * Office → Requests, refuse (slice 1.3): the reason from the rejection-reasons dictionary and the reply
 * the person reads. Both are required: a refusal always has a reason and a comment the person sees. The
 * reply is passed on as typed (data, never instructions); the service checks its length.
 */
export function parseRefuseDsrForm(form: FormValues): { id: string; reasonId: string; responseText: string } {
  const id = value(form, 'id');
  if (!z.uuid().safeParse(id).success) throw new DomainError('errors.not_found');
  const issues: FormIssue[] = [];
  const reasonId = value(form, 'reasonId') ?? '';
  const parsed = refuseSchema.safeParse({ id, reasonId });
  if (reasonId === '') issues.push({ path: 'reasonId', code: 'errors.field.required', values: {} });
  else if (!parsed.success)
    issues.push({ path: 'reasonId', code: 'errors.field.invalid_format', values: {} });
  const responseText = value(form, 'responseText') ?? '';
  if (responseText.trim() === '')
    issues.push({ path: 'responseText', code: 'errors.field.required', values: {} });
  const [first] = issues;
  if (first && issues.length === 1) throw new DomainError(first.code, { field: first.path });
  if (issues.length > 1 || !parsed.success) throw new FormValidationError(issues);
  return { id: parsed.data.id, reasonId: parsed.data.reasonId, responseText };
}
