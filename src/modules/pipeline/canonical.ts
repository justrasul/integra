import { type Actor, actingRole, authorize } from '@/modules/access';
import { appendAudit, canonicalWrittenBody } from '@/modules/audit';
import { type CanonicalField, readHumanCanonical, writeHumanCanonical } from '@/modules/content';
import { type Db, type Tx, withActor } from '@/platform/db';
import { ConflictError } from '@/platform/errors';
import { authorResource, requireTopicRow, staffResource, type TopicRow } from './topic-row';

// The human canonical English title and summary of a topic's card (docs/plans/stage-1.md slice 1.4,
// "Human canonical summary"): written by the protocol office that may route the topic (topic.write_canonical,
// its level allowed) or by the topic's author. Audit content.canonical_written in the same transaction:
// the protocol office's on the topic's current company chain, the author's on the submission company's
// chain. The audit entry carries the text's ID, field, locale and the hash of the original it renders,
// never the text; the database refuses the text at commit without that entry (TJ001). It decides
// what may be written (content/canonical.ts).

export interface CanonicalTexts {
  title?: string;
  summary?: string;
}

/**
 * Writes the given canonical texts for the topic's card version in force, in the caller's transaction
 * bound to the actor. A field that already has a current canonical text with the same words is left as
 * it is; different words are errors.content.canonical_exists (one per original). Returns the text IDs
 * written. Errors: ForbiddenError, and those of writeHumanCanonical.
 */
export async function writeTopicCanonicalIn(
  tx: Tx,
  actor: Actor,
  t: TopicRow,
  texts: CanonicalTexts,
): Promise<{ field: CanonicalField; textId: string }[]> {
  const own = t.authorId === actor.userId;
  const resource = own ? authorResource(t) : staffResource(t);
  authorize(actor, 'topic.write_canonical', resource);
  const role = actingRole(actor, 'topic.write_canonical', resource);
  if (!role) throw new Error('unreachable: authorised without a role');
  const existing = await readHumanCanonical(tx, t.cardVersionId);
  const written: { field: CanonicalField; textId: string }[] = [];
  for (const field of ['title', 'summary'] as const) {
    const text = texts[field];
    if (text === undefined) continue;
    if (existing[field]?.text === text) continue;
    const row = await writeHumanCanonical(tx, { cardVersionId: t.cardVersionId, field, text });
    await appendAudit(tx, {
      companyId: own ? t.authorCompanyId : t.companyId,
      ...canonicalWrittenBody({
        textId: row.id,
        topicId: t.topicId,
        submissionId: t.submissionId,
        cardVersionId: t.cardVersionId,
        field,
        locale: row.locale,
        sourceSha256: row.sourceSha256,
      }),
      actor: { id: actor.userId, role: role.role },
      requestId: actor.requestId ?? null,
    });
    written.push({ field, textId: row.id });
  }
  return written;
}

export interface WriteCanonicalInput extends CanonicalTexts {
  topicId: string;
  /** The topic revision the writer saw: a newer one in between is a conflict. */
  expectedRevision: number;
}

/**
 * The canonical English title and summary as a step of its own (the author's page or the office's topic
 * view; routing writes them in its own transaction, routing/confirm.ts). Errors: errors.not_found,
 * errors.conflict.stale_revision, ForbiddenError, and those of writeHumanCanonical.
 */
export async function writeTopicCanonical(
  db: Db,
  actor: Actor,
  input: WriteCanonicalInput,
): Promise<{ field: CanonicalField; textId: string }[]> {
  return withActor(db, { userId: actor.userId, requestId: actor.requestId }, async (tx) => {
    const t = await requireTopicRow(tx, input.topicId);
    if (t.revision !== input.expectedRevision) throw new ConflictError();
    return writeTopicCanonicalIn(tx, actor, t, { title: input.title, summary: input.summary });
  });
}
