import { notFound } from 'next/navigation';
import { localizedName, shortId } from '@/app/_lib/names';
import type { CardValues } from '@/components/CardFieldList';
import { type Actor, ForbiddenError } from '@/modules/access';
import { dictionaries } from '@/modules/config';
import { getStaffTopic, type StaffTopic, topicIdOfPublicId } from '@/modules/pipeline';
import { db } from '@/platform/db';
import { isDomainError } from '@/platform/errors';
import { topicIdFromParam } from '../cabinet/display';

// Server helpers of the staff topic screens (slice 1.4): the topic as the staff view gives it, and the
// dictionary names the screens show beside codes and IDs.

/** The staff topic for a path segment: notFound() for a malformed or invisible topic; 'forbidden' when the policy refuses. */
export async function loadStaffTopic(
  actor: Actor,
  raw: string,
): Promise<{ publicId: string; topic: StaffTopic } | 'forbidden'> {
  const publicId = topicIdFromParam(raw);
  if (!publicId) notFound();
  const topicId = await topicIdOfPublicId(db(), actor, publicId);
  if (!topicId) notFound();
  try {
    return { publicId, topic: await getStaffTopic(db(), actor, topicId) };
  } catch (err) {
    if (err instanceof ForbiddenError) return 'forbidden';
    if (isDomainError(err) && err.code === 'errors.not_found') notFound();
    throw err;
  }
}

export interface StaffNames {
  company: (id: string | null) => string | null;
  line: (id: string | null) => string | null;
  department: (id: string | null) => string | null;
}

/** Names of companies, lines and departments in the reader's language; the short ID when unknown. */
export async function staffNames(actor: Actor, locale: string): Promise<StaffNames> {
  const [companies, lines, departments] = await Promise.all([
    dictionaries.list(db(), actor, 'company', { includeInactive: true }),
    dictionaries.list(db(), actor, 'business_line', { includeInactive: true }),
    dictionaries.list(db(), actor, 'department', { includeInactive: true }),
  ]);
  const of =
    (entries: readonly { id: string; name: Parameters<typeof localizedName>[0] }[]) =>
    (id: string | null): string | null => {
      if (!id) return null;
      const entry = entries.find((e) => e.id === id);
      return entry ? localizedName(entry.name, locale) : shortId(id);
    };
  return { company: of(companies), line: of(lines), department: of(departments) };
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/** The card of a staff topic as CardFieldList shows it: the author's words and the structured fields. */
export function staffCardValues(
  topic: StaffTopic,
  companyName: (id: string | null) => string | null,
): CardValues {
  const card = topic.card;
  return {
    title: topic.texts.title ?? null,
    summary: topic.texts.summary ?? null,
    ask: topic.texts.ask ?? null,
    counterparty: topic.texts.counterparty ?? null,
    timeline_text: topic.texts.timeline ?? null,
    author_brings: topic.texts.author_brings ?? null,
    company: companyName(asString(card.proposed_company_id)),
    amount_minor: asString(card.amount_minor),
    currency: asString(card.currency),
    timeline_date: asString(card.timeline_date),
  };
}

/** Whether the protocol office may route (scored, not routed) or reroute (with the curator, no escalation) now. */
export function routingOpen(topic: StaffTopic): 'route' | 'reroute' | null {
  if (topic.state !== 'active') return null;
  if (topic.stage === 'scored' && topic.routedAt === null) return 'route';
  if (topic.stage === 'with_curator' && topic.escalation === null) return 'reroute';
  return null;
}

/** The English title and summary a person still has to write before routing (card not in English). */
export function canonicalMissing(topic: StaffTopic): { title: boolean; summary: boolean } {
  if (topic.originalLanguage.split('-')[0]?.toLowerCase() === 'en') return { title: false, summary: false };
  return {
    title: topic.texts.title !== undefined && topic.canonical.title?.current !== true,
    summary: topic.texts.summary !== undefined && topic.canonical.summary?.current !== true,
  };
}
