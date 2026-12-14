import { appendAudit, routingProposedBody } from '@/modules/audit';
import { activeBusinessLines, activeCompanyIds } from '@/modules/config';
import { readCardVersion, readTopicRow } from '@/modules/pipeline';
import { sql, type Tx } from '@/platform/db';
import { uuidv7 } from '@/platform/ids';
import {
  chooseCompany,
  chooseCurator,
  chooseLine,
  explain,
  type LineMatcher,
  type RoutingCandidate,
  type RoutingRuleId,
} from './rules';

// The system's routing proposal (docs/plans/stage-1.md slice 1.4 "routing.proposed (system)"; §E.1). The
// scoring job runs it after the assessment, in the same transaction on the pipeline handle (tema_worker,
// no actor): for a topic waiting in the routing queue (stage scored, active, not routed, no open
// escalation) that has no proposal for its current revision, the rules (rules.ts) propose a company,
// line and curator, stored as a tema.routing_proposals row with an explanation of codes, and the audit
// entry routing.proposed as the system on the topic's current company chain. A resubmission that changed
// the company (`resubmit_reroute`) brings the topic back here with a new revision, so it gets a new
// proposal; a resubmission to the same curator does not (the topic is not in the queue). A proposal
// never routes: the protocol office confirms or changes it (confirm.ts). No department rule exists yet.

export type ProposeRoutingResult =
  | {
      status: 'proposed';
      topicId: string;
      proposalId: string;
      companyId: string;
      businessLineId: string | null;
      curatorId: string | null;
      ruleIds: RoutingRuleId[];
    }
  | {
      status: 'skipped';
      topicId: string;
      why: 'not_found' | 'not_in_queue' | 'already_proposed' | 'no_company';
    };

/** The card fields the rules read: free text that may name a line. */
const LINE_TEXT_FIELDS = ['title', 'summary', 'ask'] as const;

/**
 * Proposes a routing for the topic in the caller's transaction (the worker's; see the file comment).
 * `matcher` is the dictionary match of the intake module (prefill.matchDictionary), passed in by the
 * composition root. Idempotent per topic revision.
 */
export async function proposeRouting(
  tx: Tx,
  input: { topicId: string; matcher: LineMatcher },
): Promise<ProposeRoutingResult> {
  const t = await readTopicRow(tx, input.topicId);
  if (!t) return { status: 'skipped', topicId: input.topicId, why: 'not_found' };
  if (t.stage !== 'scored' || t.state !== 'active' || t.routedAt !== null || t.openEscalationId !== null) {
    return { status: 'skipped', topicId: t.topicId, why: 'not_in_queue' };
  }
  const existing = await tx
    .selectFrom('tema.routing_proposals')
    .select('id')
    .where('topic_id', '=', t.topicId)
    .where('topic_revision', '=', t.revision)
    .executeTakeFirst();
  if (existing) return { status: 'skipped', topicId: t.topicId, why: 'already_proposed' };

  const card = await readCardVersion(tx, t.cardVersionId);
  const proposed = card.fields.proposed_company_id;
  const candidateCompany = typeof proposed === 'string' ? proposed : null;
  const companyId = chooseCompany(
    candidateCompany,
    await activeCompanyIds(tx, candidateCompany ? [candidateCompany] : []),
  );
  if (!companyId) return { status: 'skipped', topicId: t.topicId, why: 'no_company' };

  const lines = await activeBusinessLines(tx, companyId);
  const line = chooseLine(
    LINE_TEXT_FIELDS.map((f) => card.texts[f] ?? ''),
    lines.map((l) => ({ id: l.id, names: l.nameI18n, keywords: l.keywordsI18n })),
    input.matcher,
  );
  const { rows } = await sql<{ user_id: string; max_confidentiality: number; default_curator: boolean }>`
    select user_id, max_confidentiality, default_curator
      from tema.routing_candidates(${companyId}::uuid, ${line?.lineId ?? null}::uuid)`.execute(tx);
  const candidates: RoutingCandidate[] = rows.map((r) => ({
    userId: r.user_id,
    maxConfidentiality: Number(r.max_confidentiality),
    defaultCurator: r.default_curator,
  }));
  const curator = chooseCurator(candidates, { level: t.confidentiality, authorId: t.authorId });
  const explanation = explain({ line, curator });

  const proposalId = uuidv7();
  await tx
    .insertInto('tema.routing_proposals')
    .values({
      id: proposalId,
      topic_id: t.topicId,
      topic_revision: t.revision,
      proposed_company_id: companyId,
      proposed_business_line_id: line?.lineId ?? null,
      proposed_department_id: null,
      proposed_curator_id: curator.curatorId,
      settings_version_id: null,
      explanation: JSON.stringify(explanation),
    })
    .execute();
  await appendAudit(tx, {
    companyId: t.companyId,
    ...routingProposedBody({
      topicId: t.topicId,
      submissionId: t.submissionId,
      proposalId,
      ruleIds: explanation.rule_ids,
      settingsVersionId: null,
    }),
    actor: { id: null, role: 'system' },
    requestId: null,
  });
  return {
    status: 'proposed',
    topicId: t.topicId,
    proposalId,
    companyId,
    businessLineId: line?.lineId ?? null,
    curatorId: curator.curatorId,
    ruleIds: explanation.rule_ids,
  };
}
