import { type Actor, authorize } from '@/modules/access';
import { appendAudit, type ConflictRelation, conflictDeclaredBody } from '@/modules/audit';
import { replyLanguage, writeOriginal } from '@/modules/content';
import { type Db, sql, type Tx, withActor } from '@/platform/db';
import { ConflictError, DomainError } from '@/platform/errors';
import { uuidv7 } from '@/platform/ids';
import type { DeciderRole } from '@/platform/schema';
import { openDecisionRoles } from './staff-view';
import { mapTopicError } from './topic-errors';
import { requireTopicRow, staffResource, type TopicRow } from './topic-row';

// The conflict step before a decision (docs/plans/stage-1.md slice 1.4 "Parties at the conflict step",
// "Declarations", "Conflicts"; §B.4; owner's working default §L item 6).
// - The parties: tema.conflict_parties shows a decider the author and the sponsor who issued the
//   author's access code, with their companies, only while a decision is open to them on the topic; it
//   writes its read event (topic.parties_viewed: subject topic, scope conflict_parties:<reach>) in the
//   same statement, so a read event that cannot be written returns nothing. The loader records no
//   second event. Outside this step a decider sees the author as a role and a company.
// - The declaration: the decider's own, for the topic's current revision (tema.conflict_declarations;
//   its guard checks the person, the revision, the relation and that a decision is open). A note is the
//   person's own words, stored as a content text (owner conflict_note, field body) before the
//   declaration that names it. Audit conflict.declared on the topic's current company chain, in the
//   decider's role; the note's text ID only. A declared conflict blocks every later decision of that
//   person on the topic (TK003): the screen tells them to ask the protocol office to reroute.

const RELATIONS: readonly ConflictRelation[] = ['none', 'financial', 'family', 'employment', 'other'];

/** A party at the conflict step: the author or the sponsor, with the company the party acts for. */
export interface ConflictParty {
  party: 'author' | 'sponsor';
  userId: string;
  /** The person's name as stored: a person's data, shown and logged at this step only. */
  displayName: string;
  /** The author company; for the sponsor, the company of the access code (null without one). */
  companyId: string | null;
}

/**
 * The decider role for the conflict step: a decision is open to the actor in it (staff-view.ts). The
 * relations of topic.declare_conflict and topic.read_parties_for_conflict are those of topic.decide.
 */
export function deciderRole(
  actor: Actor,
  t: TopicRow,
  action: 'topic.declare_conflict' | 'topic.read_parties_for_conflict',
): DeciderRole {
  const role = openDecisionRoles(actor, t)[0];
  if (role) return role;
  authorize(actor, action, staffResource(t));
  throw new DomainError('errors.decision.not_open');
}

/**
 * The parties at the conflict step (see the file comment). Errors: errors.not_found, ForbiddenError,
 * errors.decision.not_open (the relation allows it, the topic's position leaves the actor no decision).
 */
export async function getConflictParties(db: Db, actor: Actor, topicId: string): Promise<ConflictParty[]> {
  return withActor(db, { userId: actor.userId, requestId: actor.requestId }, async (tx) => {
    const t = await requireTopicRow(tx, topicId);
    if (t.authorId === actor.userId) throw new DomainError('errors.not_found');
    deciderRole(actor, t, 'topic.read_parties_for_conflict');
    try {
      const { rows } = await sql<{
        party: 'author' | 'sponsor';
        user_id: string;
        display_name: string;
        company_id: string | null;
      }>`select * from tema.conflict_parties(${t.topicId}::uuid, ${actor.requestId ?? null})`.execute(tx);
      return rows.map((r) => ({
        party: r.party,
        userId: r.user_id,
        displayName: r.display_name,
        companyId: r.company_id,
      }));
    } catch (error) {
      mapTopicError(error, 'topic.read_parties_for_conflict');
    }
  });
}

export interface DeclarationInput {
  hasConflict: boolean;
  /** `none` exactly when there is no conflict. */
  relation: ConflictRelation;
  /** The decider's own words about the conflict; optional. */
  note?: string | null;
}

export interface Declaration {
  declarationId: string;
  topicRevision: number;
  hasConflict: boolean;
  role: DeciderRole;
}

/**
 * Writes the actor's declaration for the topic's current revision in the caller's transaction (bound to
 * the actor), with its note and its audit entry. Used by declareConflict and by the decision step, which
 * declares "no conflict" in its own transaction when the decider made no declaration before.
 */
export async function declareIn(
  tx: Tx,
  actor: Actor,
  t: TopicRow,
  input: DeclarationInput,
): Promise<Declaration> {
  if (!RELATIONS.includes(input.relation) || input.hasConflict !== (input.relation !== 'none')) {
    throw new DomainError('errors.validation');
  }
  const role = deciderRole(actor, t, 'topic.declare_conflict');
  const declarationId = uuidv7();
  let noteTextId: string | null = null;
  if (input.note !== undefined && input.note !== null && input.note.trim() !== '') {
    const note = await writeOriginal(tx, {
      ownerType: 'conflict_note',
      ownerId: declarationId,
      field: 'body',
      locale: replyLanguage(input.note, actor.locale),
      text: input.note,
    });
    noteTextId = note.id;
  }
  try {
    await tx
      .insertInto('tema.conflict_declarations')
      .values({
        id: declarationId,
        topic_id: t.topicId,
        topic_revision: t.revision,
        user_id: actor.userId,
        has_conflict: input.hasConflict,
        relation: input.relation,
        note_text_id: noteTextId,
      })
      .execute();
  } catch (error) {
    mapTopicError(error, 'topic.declare_conflict');
  }
  await appendAudit(tx, {
    companyId: t.companyId,
    ...conflictDeclaredBody({
      declarationId,
      topicId: t.topicId,
      submissionId: t.submissionId,
      topicRevision: t.revision,
      hasConflict: input.hasConflict,
      relation: input.relation,
      noteTextId,
    }),
    actor: { id: actor.userId, role },
    requestId: actor.requestId ?? null,
  });
  return { declarationId, topicRevision: t.revision, hasConflict: input.hasConflict, role };
}

export interface DeclareConflictInput extends DeclarationInput {
  topicId: string;
  /** The topic revision the decider saw: the declaration is bound to it. */
  expectedRevision: number;
}

/**
 * The conflict declaration as a step of its own (see the file comment). With `hasConflict` the decider
 * may not decide on the topic any more. Errors: errors.not_found, errors.conflict.stale_revision,
 * ForbiddenError, errors.decision.not_open, errors.validation, errors.field.too_long (field body).
 */
export async function declareConflict(
  db: Db,
  actor: Actor,
  input: DeclareConflictInput,
): Promise<Declaration> {
  return withActor(db, { userId: actor.userId, requestId: actor.requestId }, async (tx) => {
    const t = await requireTopicRow(tx, input.topicId);
    if (t.authorId === actor.userId) throw new DomainError('errors.not_found');
    if (t.revision !== input.expectedRevision) throw new ConflictError();
    return declareIn(tx, actor, t, input);
  });
}
