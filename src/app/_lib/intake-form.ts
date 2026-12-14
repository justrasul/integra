import { z } from 'zod';
import { CARD_TEXT_FIELDS, type CardFields } from '@/modules/pipeline';
import { DomainError } from '@/platform/errors';
import { type FormIssue, FormValidationError } from './consent-form';
import { CARD_CURRENCIES } from './currencies';

// Form input of the submission steps (slice 1.3), parsed with Zod before anything reaches the intake
// module. Each parser returns the typed input or throws a DomainError that names the form control, so
// the screen puts the message next to it. The intake module checks everything again (levels, states,
// revisions, the card schema); these parsers only make sure a malformed value is refused with a field
// message instead of being passed on. The author's text is data: it is passed on as it is, never read
// for meaning here.

interface FormValues {
  get(name: string): unknown;
}

function value(form: FormValues, name: string): string | undefined {
  const v = form.get(name);
  return typeof v === 'string' ? v : undefined;
}

const uuid = z.uuid();

/** A submission ID from a hidden field: anything but a UUID cannot name one ("not found"). */
function submissionId(form: FormValues): string {
  const parsed = uuid.safeParse(value(form, 'submissionId'));
  if (!parsed.success) throw new DomainError('errors.not_found');
  return parsed.data;
}

/** The card revision the author saw, from a hidden field. */
function revision(form: FormValues): number {
  const parsed = z.coerce.number().int().positive().safeParse(value(form, 'revision'));
  if (!parsed.success) throw new DomainError('errors.conflict.stale_revision');
  return parsed.data;
}

const startSchema = z.object({ companyId: uuid, level: z.enum(['1', '2', '3']) });

/** Step "level": the author company and the level. C3 is passed on, so the service refuses it with its reason. */
export function parseStartForm(form: FormValues): { companyId: string; confidentiality: 1 | 2 | 3 } {
  const raw = { companyId: value(form, 'companyId'), level: value(form, 'level') };
  const issues: FormIssue[] = [];
  const company = startSchema.shape.companyId.safeParse(raw.companyId);
  if (!company.success) issues.push({ path: 'companyId', code: 'errors.field.required', values: {} });
  const level = startSchema.shape.level.safeParse(raw.level);
  if (!level.success) {
    issues.push({
      path: 'level',
      code: raw.level ? 'errors.field.invalid_format' : 'errors.field.required',
      values: {},
    });
  }
  const [first] = issues;
  if (first && issues.length === 1) throw new DomainError(first.code, { field: first.path });
  if (!company.success || !level.success) throw new FormValidationError(issues);
  return { companyId: company.data, confidentiality: Number(level.data) as 1 | 2 | 3 };
}

/** Step "text": the typed proposal, as typed. */
export function parseTextForm(form: FormValues): { submissionId: string; text: string } {
  const id = submissionId(form);
  const text = value(form, 'text') ?? '';
  if (text.trim() === '') throw new DomainError('errors.field.required', { field: 'text' });
  return { submissionId: id, text };
}

/** A clarifying question's answer. */
export function parseAnswerForm(form: FormValues): {
  submissionId: string;
  questionId: string;
  text: string;
} {
  const id = submissionId(form);
  const question = uuid.safeParse(value(form, 'questionId'));
  if (!question.success) throw new DomainError('errors.not_found');
  const text = value(form, 'text') ?? '';
  if (text.trim() === '') throw new DomainError('errors.field.required', { field: 'text' });
  return { submissionId: id, questionId: question.data, text };
}

/** "Go on without answering": the submission only. */
export function parseSubmissionForm(form: FormValues): { submissionId: string } {
  return { submissionId: submissionId(form) };
}

const languageSchema = z.string().regex(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/);

/** The language chip: the language the author picks for the original. */
export function parseLanguageForm(form: FormValues): {
  submissionId: string;
  expectedRevision: number;
  language: string;
} {
  const id = submissionId(form);
  const expectedRevision = revision(form);
  const raw = value(form, 'language');
  if (!raw) throw new DomainError('errors.field.required', { field: 'language' });
  const parsed = languageSchema.safeParse(raw);
  if (!parsed.success) throw new DomainError('errors.field.invalid_format', { field: 'language' });
  return { submissionId: id, expectedRevision, language: parsed.data };
}

/** Confirmation: the card revision the author saw. */
export function parseConfirmForm(form: FormValues): { submissionId: string; expectedRevision: number } {
  return { submissionId: submissionId(form), expectedRevision: revision(form) };
}

/**
 * An amount as the author types it ("15000000", "15 000 000,50", "15000000.50") in minor units of the
 * currency, as a decimal string (no float). Null for an empty field; undefined when it cannot be read or
 * has more fraction digits than the currency has.
 */
export function decimalToMinor(input: string, minorDigits: number): string | null | undefined {
  const compact = input.replace(/[\s  '’]/g, '');
  if (compact === '') return null;
  if (compact.includes(',') && compact.includes('.')) return undefined;
  const m = /^(\d+)(?:[.,](\d+))?$/.exec(compact);
  if (!m) return undefined;
  const whole = m[1] ?? '0';
  const fraction = m[2] ?? '';
  if (fraction.length > minorDigits) return undefined;
  const digits = `${whole}${fraction.padEnd(minorDigits, '0')}`.replace(/^0+(?=\d)/, '');
  return digits.length > 18 ? undefined : digits;
}

/** Minor units back to the decimal the author typed (for the edit form), with a dot. */
export function minorToDecimalInput(minor: string | null | undefined, minorDigits: number): string {
  if (!minor) return '';
  if (minorDigits === 0) return minor;
  const padded = minor.padStart(minorDigits + 1, '0');
  const whole = padded.slice(0, -minorDigits);
  const fraction = padded.slice(-minorDigits).replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : whole;
}

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/**
 * The card's edit form: every editable field, an empty control meaning "not known". The level is not
 * on the form (it cannot change); the caller keeps the stored one. `minorDigits` gives the digits of a
 * currency code (formatting module).
 */
export function parseCardForm(
  form: FormValues,
  minorDigits: (currency: string) => number,
): { submissionId: string; expectedRevision: number; fields: Omit<CardFields, 'confidentiality'> } {
  const id = submissionId(form);
  const expectedRevision = revision(form);
  const fields: Record<string, string | null> = {};
  for (const name of CARD_TEXT_FIELDS) {
    const raw = (value(form, name) ?? '').trim();
    fields[name] = raw === '' ? null : raw;
  }
  const issues: FormIssue[] = [];
  const company = value(form, 'proposed_company_id') ?? '';
  if (company === '') fields.proposed_company_id = null;
  else if (uuid.safeParse(company).success) fields.proposed_company_id = company;
  else issues.push({ path: 'proposed_company_id', code: 'errors.field.invalid_format', values: {} });

  const currency = value(form, 'currency') ?? '';
  if (currency === '') fields.currency = null;
  else if ((CARD_CURRENCIES as readonly string[]).includes(currency)) fields.currency = currency;
  else issues.push({ path: 'currency', code: 'errors.field.invalid_format', values: {} });

  const amount = value(form, 'amount_minor') ?? '';
  const minor = decimalToMinor(amount, fields.currency ? minorDigits(fields.currency) : 2);
  if (minor === undefined)
    issues.push({ path: 'amount_minor', code: 'errors.field.invalid_format', values: {} });
  else fields.amount_minor = minor;
  if (minor && !fields.currency && !issues.some((i) => i.path === 'currency')) {
    issues.push({ path: 'currency', code: 'errors.field.required', values: {} });
  }

  const date = value(form, 'timeline_date') ?? '';
  if (date === '') fields.timeline_date = null;
  else if (dateSchema.safeParse(date).success) fields.timeline_date = date;
  else issues.push({ path: 'timeline_date', code: 'errors.field.invalid_format', values: {} });

  const [first] = issues;
  if (first && issues.length === 1) throw new DomainError(first.code, { field: first.path });
  if (issues.length > 1) throw new FormValidationError(issues);
  return { submissionId: id, expectedRevision, fields: fields as Omit<CardFields, 'confidentiality'> };
}
