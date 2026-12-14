import {
  appendAudit,
  consentRecordedBody,
  consentWithdrawnBody,
  dsrClosedBody,
  dsrReceivedBody,
} from '@/modules/audit';
import { type Db, type Executor, sql, withActor } from '@/platform/db';
import { DomainError } from '@/platform/errors';
import type { ConsentPurpose } from '@/platform/schema';
import { authorize } from './policy';
import { ACCESS_DEFAULTS } from './settings';
import type { Actor } from './types';

// Consent v3 (docs/plans/stage-1.md slice 1.2, §B.1; ADR 0010, amendment of slice 1.2).
//
// The database is the authority: tema.consents_guard accepts a row only at the current text version (and
// a cross-border row only while the foreign path is on), tema.consents_withdraw_only lets only the person
// set withdrawn_at once, and tema.live_consents gives the state every model call reads. This file is the
// application's way in: it authorises the self action, writes the rows and logs each one in the same
// transaction, on the chain of the person's own actions (tema.self_chain_company, §B.1).
//
// The AI choice lives here and nowhere else: "with AI" is a granted ai_processing row, "without AI" a
// refused one, and turning AI off later withdraws the granted row. The submission form shows the live
// value; it never asks again (§D.2, "One AI choice").

export type AiProcessingState = 'granted' | 'refused' | 'none' | 'withdrawn';

/** tema.live_consents for one person. */
export interface LiveConsents {
  /** A personal-data consent at the current text version, given and not withdrawn. */
  personalData: boolean;
  /** The AI choice at the current text version; `none` until the person (re-)accepts. */
  aiProcessing: AiProcessingState;
  crossBorderTransfer: boolean;
  /** The current text version these values were read at. */
  textVersion: string;
  /** The version of the person's latest personal-data consent, of any version; null if none. */
  acceptedVersion: string | null;
}

const SQLSTATE_ERRORS: Record<string, string> = {
  TC001: 'errors.consent.version_outdated',
  TC002: 'errors.consent.cross_border_unavailable',
  TC003: 'errors.consent.cross_border_unavailable',
  TC004: 'errors.consent.nothing_to_withdraw',
  TC005: 'errors.forbidden',
  TC006: 'errors.consent.personal_data_required',
};

/** Turns a refusal of the consent triggers into the matching DomainError; anything else is rethrown. */
function mapConsentError(error: unknown): never {
  const state = (error as { code?: unknown } | null)?.code;
  const key = typeof state === 'string' ? SQLSTATE_ERRORS[state] : undefined;
  if (key) throw new DomainError(key);
  throw error;
}

async function readLive(tx: Executor, userId: string): Promise<LiveConsents> {
  const result = await sql<{
    personal_data: boolean;
    ai_processing: AiProcessingState;
    cross_border_transfer: boolean;
    text_version: string;
    accepted_version: string | null;
  }>`select * from tema.live_consents(${userId}::uuid)`.execute(tx);
  const row = result.rows[0];
  if (!row) throw new Error('tema.live_consents returned no row');
  return {
    personalData: row.personal_data,
    aiProcessing: row.ai_processing,
    crossBorderTransfer: row.cross_border_transfer,
    textVersion: row.text_version,
    acceptedVersion: row.accepted_version,
  };
}

/**
 * Takes the person's consent lock (tema.lock_consents), the first statement of every grant and
 * withdrawal: a change reads the live state after every change of the same person that committed before
 * it, and two changes cannot interleave (a withdrawal concurrent with a re-acceptance waits for it). The
 * intake steps take it too before they check the consent (src/modules/intake/shared.ts).
 */
export async function lockConsents(tx: Executor, userId: string): Promise<void> {
  await sql`select tema.lock_consents(${userId}::uuid)`.execute(tx);
}

/** The chain of the person's own actions (§B.1): author membership, else earliest membership, else holding. */
async function selfChainCompany(tx: Executor, userId: string): Promise<string> {
  const result = await sql<{
    id: string | null;
  }>`select tema.self_chain_company(${userId}::uuid) as id`.execute(tx);
  const id = result.rows[0]?.id;
  if (!id) throw new Error('no chain for the person’s own actions: the holding is missing');
  return id;
}

/**
 * The live consent state of the actor, or of a person in the scope of the actor's protocol-office or
 * auditor role (§B.1; other roles are refused with SQLSTATE 42501). Read in its own transaction; a model
 * task reads it again at every call (§D.2).
 */
export async function liveConsents(
  db: Db,
  actor: Actor,
  userId: string = actor.userId,
): Promise<LiveConsents> {
  return withActor(db, { userId: actor.userId, requestId: actor.requestId }, (tx) => readLive(tx, userId));
}

/**
 * tema.live_consents of the actor in the caller's transaction (bound to the actor with withActor): the
 * submission step checks the consent again inside its own transaction (§D.2, slice 1.3).
 */
export async function liveConsentsIn(tx: Executor, userId: string): Promise<LiveConsents> {
  return readLive(tx, userId);
}

/**
 * The actor's own latest personal-data consent at the current wording, when it is given and not
 * withdrawn; null otherwise. The consent a new submission names (tema.submissions_consent_guard checks
 * the same). Read in the caller's transaction, bound to the actor; row-level security shows own rows only.
 */
export async function currentPersonalDataConsentId(tx: Executor, userId: string): Promise<string | null> {
  const result = await sql<{ id: string; granted: boolean; withdrawn_at: Date | null }>`
    select k.id, k.granted, k.withdrawn_at
      from tema.consents k
     where k.user_id = ${userId}::uuid and k.purpose = 'personal_data'
       and k.text_version = tema.current_consent_text_version()
     order by k.given_at desc, k.id desc
     limit 1`.execute(tx);
  const row = result.rows[0];
  return row?.granted && row.withdrawn_at === null ? row.id : null;
}

/**
 * True when the person must see the re-acceptance screen before the submission form: no live
 * personal-data consent at the current text version (an older wording, or a withdrawal), or no AI
 * choice at the current version. The earlier AI choice is not carried over (§L item 28).
 */
export function needsReacceptance(live: Pick<LiveConsents, 'personalData' | 'aiProcessing'>): boolean {
  return !live.personalData || live.aiProcessing === 'none';
}

export interface GrantConsentInput {
  /** Give the personal-data consent; required on the re-acceptance screen. Only `true` is accepted. */
  personalData?: true;
  /**
   * The AI choice: `true` with AI (a granted row), `false` without AI (a refused row). Required on the
   * re-acceptance screen. To turn AI off once it is on, withdraw it (withdrawConsent).
   */
  aiProcessing?: boolean;
  /** Only while the foreign path is on; the database refuses it otherwise. Only `true` is accepted. */
  crossBorderTransfer?: true;
  /** The language the person read the wording in. */
  locale: string;
}

/**
 * Records the person's own consents at the current text version: one row per purpose that changes, each
 * logged as consent.recorded in the same transaction. Returns the live state afterwards. Errors
 * (DomainError codes): errors.consent.reacceptance_incomplete, errors.consent.personal_data_required,
 * errors.consent.withdraw_instead, errors.consent.cross_border_unavailable,
 * errors.consent.version_outdated, errors.field.invalid_format (field locale).
 */
export async function grantConsent(db: Db, actor: Actor, input: GrantConsentInput): Promise<LiveConsents> {
  authorize(actor, 'consent.grant', { ownerId: actor.userId });
  if (typeof input.locale !== 'string' || !/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(input.locale)) {
    throw new DomainError('errors.field.invalid_format', { field: 'locale' });
  }
  if (input.personalData !== undefined && input.personalData !== true) {
    throw new DomainError('errors.consent.personal_data_required');
  }
  if (input.crossBorderTransfer !== undefined && input.crossBorderTransfer !== true) {
    throw new DomainError('errors.consent.cross_border_unavailable');
  }
  if (input.aiProcessing !== undefined && typeof input.aiProcessing !== 'boolean') {
    throw new DomainError('errors.consent.reacceptance_incomplete');
  }
  return withActor(db, { userId: actor.userId, requestId: actor.requestId }, async (tx) => {
    await lockConsents(tx, actor.userId);
    const live = await readLive(tx, actor.userId);
    if (needsReacceptance(live) && (input.personalData !== true || input.aiProcessing === undefined)) {
      throw new DomainError('errors.consent.reacceptance_incomplete');
    }
    if (!live.personalData && input.personalData !== true) {
      throw new DomainError('errors.consent.personal_data_required');
    }
    if (input.aiProcessing === false && live.aiProcessing === 'granted') {
      throw new DomainError('errors.consent.withdraw_instead');
    }

    const rows: { purpose: ConsentPurpose; granted: boolean }[] = [];
    if (input.personalData === true && !live.personalData)
      rows.push({ purpose: 'personal_data', granted: true });
    if (input.aiProcessing !== undefined) {
      const wanted: AiProcessingState = input.aiProcessing ? 'granted' : 'refused';
      if (live.aiProcessing !== wanted) rows.push({ purpose: 'ai_processing', granted: input.aiProcessing });
    }
    if (input.crossBorderTransfer === true && !live.crossBorderTransfer) {
      rows.push({ purpose: 'cross_border_transfer', granted: true });
    }
    if (rows.length === 0) return live;

    const companyId = await selfChainCompany(tx, actor.userId);
    for (const row of rows) {
      const inserted = await tx
        .insertInto('tema.consents')
        .values({
          user_id: actor.userId,
          purpose: row.purpose,
          granted: row.granted,
          text_version: ACCESS_DEFAULTS.consentTextVersion,
          locale: input.locale,
          channel: 'web',
        })
        .returning(['id', 'text_version'])
        .executeTakeFirstOrThrow()
        .catch(mapConsentError);
      const body = consentRecordedBody({
        consentId: inserted.id,
        userId: actor.userId,
        purpose: row.purpose,
        granted: row.granted,
        textVersion: inserted.text_version,
        channel: 'web',
      });
      await appendAudit(tx, {
        companyId,
        ...body,
        actor: { id: actor.userId, role: null },
        requestId: actor.requestId ?? null,
      });
    }
    return readLive(tx, actor.userId);
  });
}

export interface WithdrawConsentResult {
  /**
   * The consents withdrawn: every given, not yet withdrawn row of the purpose, of any version; for
   * personal data also the AI and cross-border rows (they rest on it).
   */
  consentIds: string[];
  /** The withdrawal request in the register, answered at once. */
  requestId: string;
  live: LiveConsents;
}

/** The purposes one withdrawal covers: personal data carries the AI and cross-border consents with it. */
const WITHDRAWN_WITH: Record<ConsentPurpose, ConsentPurpose[]> = {
  personal_data: ['personal_data', 'ai_processing', 'cross_border_transfer'],
  ai_processing: ['ai_processing'],
  cross_border_transfer: ['cross_border_transfer'],
};

/**
 * Withdraws the person's own consent for one purpose: every given, not yet withdrawn row of it (an
 * older wording included), each logged as consent.withdrawn. Withdrawing personal data withdraws the AI
 * and cross-border consents too: both rest on it, and neither comes back by itself when personal data
 * is given again (tema.live_consents counts them only when given after the personal-data consent in
 * force). In the same transaction one withdrawal request is entered in the register, naming the latest
 * withdrawn row of the purpose, and answered at once (§B.1): dsr.received by the person, then
 * dsr.answered by the system. Errors: errors.consent.nothing_to_withdraw.
 */
export async function withdrawConsent(
  db: Db,
  actor: Actor,
  input: { purpose: ConsentPurpose },
): Promise<WithdrawConsentResult> {
  authorize(actor, 'consent.withdraw', { ownerId: actor.userId });
  if (!['personal_data', 'ai_processing', 'cross_border_transfer'].includes(input.purpose)) {
    throw new DomainError('errors.field.invalid_format', { field: 'purpose' });
  }
  return withActor(db, { userId: actor.userId, requestId: actor.requestId }, async (tx) => {
    await lockConsents(tx, actor.userId);
    const withdrawn = await tx
      .updateTable('tema.consents')
      .set({ withdrawn_at: sql<Date>`now()` })
      .where('user_id', '=', actor.userId)
      .where('purpose', 'in', WITHDRAWN_WITH[input.purpose])
      .where('granted', '=', true)
      .where('withdrawn_at', 'is', null)
      .returning(['id', 'purpose', 'text_version', 'withdrawn_at', 'given_at'])
      .execute()
      .catch(mapConsentError);
    const named = withdrawn.filter((r) => r.purpose === input.purpose);
    if (named.length === 0) throw new DomainError('errors.consent.nothing_to_withdraw');
    withdrawn.sort((a, b) => a.given_at.getTime() - b.given_at.getTime() || a.id.localeCompare(b.id));

    const companyId = await selfChainCompany(tx, actor.userId);
    const actorRef = { id: actor.userId, role: null };
    const requestId = actor.requestId ?? null;
    for (const row of withdrawn) {
      await appendAudit(tx, {
        companyId,
        ...consentWithdrawnBody({
          consentId: row.id,
          userId: actor.userId,
          purpose: row.purpose,
          textVersion: row.text_version,
          withdrawnAt: row.withdrawn_at ?? new Date(),
        }),
        actor: actorRef,
        requestId,
      });
    }

    const latest = named.reduce((a, b) =>
      b.given_at.getTime() > a.given_at.getTime() ||
      (b.given_at.getTime() === a.given_at.getTime() && b.id.localeCompare(a.id) > 0)
        ? b
        : a,
    );
    const request = await tx
      .insertInto('tema.data_subject_requests')
      .values({ user_id: actor.userId, kind: 'withdrawal', consent_id: latest.id })
      .returning(['id', 'company_id', 'due_at'])
      .executeTakeFirstOrThrow();
    await appendAudit(tx, {
      companyId: request.company_id,
      ...dsrReceivedBody({ requestId: request.id, kind: 'withdrawal', dueAt: request.due_at }),
      actor: actorRef,
      requestId,
    });
    await appendAudit(tx, {
      companyId: request.company_id,
      ...dsrClosedBody({
        requestId: request.id,
        kind: 'withdrawal',
        outcome: 'answered',
        before: 'open',
        dueAt: request.due_at,
      }),
      actor: { id: null, role: 'system' },
      requestId,
    });
    return {
      consentIds: withdrawn.map((r) => r.id),
      requestId: request.id,
      live: await readLive(tx, actor.userId),
    };
  });
}
