import { describe, expect, it } from 'vitest';
import {
  AUDIT_ACTIONS,
  AUDIT_BODY_SPECS,
  type AuditAction,
  type AuditBody,
  assertNoPersonalData,
  type BodiedAction,
  canonicalWrittenBody,
  cardDraftedBody,
  cardEditedBody,
  clarificationAnsweredBody,
  clarificationAskedBody,
  conflictDeclaredBody,
  consentRecordedBody,
  consentWithdrawnBody,
  dsrClosedBody,
  dsrReceivedBody,
  escalationResolvedBody,
  meetingMarkedBody,
  routingProposedBody,
  submissionClarificationRequestedBody,
  submissionCreatedBody,
  submissionProcessingStartedBody,
  submissionReadyBody,
  submissionTextAddedBody,
  topicAssessedBody,
  topicDecisionBody,
  topicRegisteredBody,
  topicResubmittedBody,
  topicRoutedBody,
} from '../src/modules/audit';
import { buildEntryBody } from '../src/modules/audit/append';
import { READ_VIEWS } from '../src/modules/audit/read-views';

// Audit bodies of the actions Stage 1 adds or now writes from the application (docs/plans/stage-1.md
// §F.0.1, §F.0.2; unit, runs here). Every builder's body goes through assertNoPersonalData and through
// the checks appendAudit applies (buildEntryBody), and its key sets equal AUDIT_BODY_SPECS. An action
// added to the registry after Stage 0 without a builder (decision lane) or a view (read lane) fails.
// The real audit.append of each action, with the verifier over the chain, is in tests/consent-v3.test.ts
// (consent.*, dsr.received, dsr.answered), tests/topics-db.test.ts (topic.registered, topic.assessed),
// tests/content-texts-db.test.ts (dsr.refused), tests/intake-flow-db.test.ts (submission.*, card.*,
// clarification.*) and tests/funnel-domain-db.test.ts (slice 1.4: topic.routed, topic.rerouted,
// content.canonical_written, conflict.declared, topic.taken, topic.returned, topic.rejected,
// topic.escalated, topic.escalation_resolved, topic.resubmitted, routing.proposed) and
// tests/dashboard.test.ts (slice 1.5: topic.meeting_marked).

/** The registry as Stage 0 closed it (commit 97e12a4); written out so that a new action cannot hide. */
const STAGE_0_ACTIONS = [
  'auth.signed_in',
  'auth.sign_in_failed',
  'auth.signed_out',
  'auth.two_factor_enabled',
  'auth.two_factor_disabled',
  'auth.passkey_added',
  'auth.passkey_removed',
  'auth.password_changed',
  'auth.session_ended',
  'auth.backup_codes_changed',
  'auth.passkey_renamed',
  'access_code.issued',
  'access_code.redeemed',
  'access_code.revoked',
  'access_code.locked',
  'access_code.attempt_failed',
  'user.created',
  'user.locale_changed',
  'user.blocked',
  'membership.granted',
  'membership.ended',
  'consent.recorded',
  'consent.withdrawn',
  'dictionary.created',
  'dictionary.updated',
  'dictionary.deactivated',
  'dictionary.reactivated',
  'config.proposed',
  'config.approved',
  'audit.chain_verified',
  'audit.checkpoint_created',
  'audit.log_viewed',
  'system.seeded',
];

const ID = '01938a6e-7a1b-7c2d-8e3f-405162738495';
const USER = '01938a6e-7a1b-7c2d-8e3f-4051627384aa';
const COMPANY = '01938a6e-7a1b-7c2d-8e3f-4051627384bb';
const AT = new Date('2026-12-14T09:30:00.000Z');

/** One body per builder and per variant the builder can produce. */
const BODIES: AuditBody[] = [
  ...(['personal_data', 'ai_processing', 'cross_border_transfer'] as const).flatMap((purpose) =>
    [true, false].map((granted) =>
      consentRecordedBody({
        consentId: ID,
        userId: USER,
        purpose,
        granted,
        textVersion: 'draft-2026-12-14.3',
        channel: 'web',
      }),
    ),
  ),
  consentWithdrawnBody({
    consentId: ID,
    userId: USER,
    purpose: 'ai_processing',
    textVersion: 'draft-2026-12-14.3',
    withdrawnAt: AT,
  }),
  ...(['withdrawal', 'access', 'objection', 'explanation'] as const).flatMap((kind) => [
    dsrReceivedBody({ requestId: ID, kind, dueAt: null }),
    dsrReceivedBody({ requestId: ID, kind, dueAt: AT }),
    dsrClosedBody({ requestId: ID, kind, outcome: 'answered', before: 'open', dueAt: AT }),
    dsrClosedBody({
      requestId: ID,
      kind,
      outcome: 'refused',
      refusalReasonId: COMPANY,
      before: 'open',
      dueAt: null,
    }),
  ]),
  ...([1, 2] as const).map((confidentiality) =>
    topicRegisteredBody({
      topicId: ID,
      submissionId: USER,
      publicId: 'T-2026-000042',
      cardVersionId: COMPANY,
      confidentiality,
      revision: 1,
    }),
  ),
  routingProposedBody({
    topicId: ID,
    submissionId: USER,
    proposalId: COMPANY,
    ruleIds: ['line-keyword:construction', 'default-curator'],
    settingsVersionId: null,
  }),
  topicAssessedBody({
    topicId: ID,
    submissionId: USER,
    mode: 'not_ai_assessed',
    reason: 'settings_off',
    scoreId: null,
    toStage: 'scored',
    revision: 2,
  }),
  topicAssessedBody({
    topicId: ID,
    submissionId: USER,
    mode: 'ai',
    reason: null,
    scoreId: COMPANY,
    toStage: 'scored',
    revision: 2,
  }),
  ...([1, 2] as const).flatMap((confidentiality) =>
    [true, false].map((manualOnly) =>
      submissionCreatedBody({
        submissionId: ID,
        confidentiality,
        manualOnly,
        inputLocale: 'ru',
        settingsVersionId: confidentiality === 1 ? COMPANY : null,
      }),
    ),
  ),
  submissionTextAddedBody({ submissionId: ID, segmentCount: 3 }),
  cardDraftedBody({
    submissionId: ID,
    cardDraftId: COMPANY,
    revision: 1,
    origin: 'rules',
    fallback: true,
    callId: null,
    language: 'ru',
    languageSource: 'detected',
  }),
  cardDraftedBody({
    submissionId: ID,
    cardDraftId: COMPANY,
    revision: 2,
    origin: 'rules',
    fallback: true,
    callId: null,
    language: null,
    languageSource: null,
  }),
  cardEditedBody({
    submissionId: ID,
    cardDraftId: COMPANY,
    revision: 3,
    fallback: false,
    callId: null,
    language: 'kk',
    languageSource: 'author',
    fields: { amount_minor: '150000000000', currency: 'KZT', proposed_company_id: COMPANY },
    previous: {
      cardDraftId: USER,
      revision: 2,
      language: 'ru',
      languageSource: 'detected',
      fields: { amount_minor: '1500000000', currency: 'KZT', timeline_date: '2027-12-31' },
    },
  }),
  submissionProcessingStartedBody({ submissionId: ID }),
  submissionClarificationRequestedBody({ submissionId: ID }),
  clarificationAskedBody({
    submissionId: ID,
    questionId: COMPANY,
    field: 'ask',
    chosenBy: 'rules',
    ordinal: 1,
  }),
  clarificationAnsweredBody({
    submissionId: ID,
    questionId: COMPANY,
    field: 'amount_minor',
    chosenBy: 'rules',
    ordinal: 2,
  }),
  ...(['processing', 'awaiting_clarification'] as const).map((before) =>
    submissionReadyBody({ submissionId: ID, before }),
  ),
  // Slice 1.4: the human funnel.
  ...(['route', 'reroute'] as const).map((action) =>
    topicRoutedBody({
      action,
      topicId: ID,
      submissionId: USER,
      routingEventId: COMPANY,
      proposalId: action === 'route' ? COMPANY : null,
      followedProposal: action === 'route',
      before: {
        companyId: COMPANY,
        businessLineId: null,
        departmentId: null,
        curatorId: action === 'route' ? null : USER,
        stage: action === 'route' ? 'scored' : 'with_curator',
      },
      after: { companyId: COMPANY, businessLineId: ID, departmentId: null, curatorId: USER },
      toStage: 'with_curator',
      revision: 3,
    }),
  ),
  ...(['title', 'summary'] as const).map((field) =>
    canonicalWrittenBody({
      textId: ID,
      topicId: ID,
      submissionId: USER,
      cardVersionId: COMPANY,
      field,
      locale: 'en',
      sourceSha256: 'a'.repeat(64),
    }),
  ),
  conflictDeclaredBody({
    declarationId: ID,
    topicId: ID,
    submissionId: USER,
    topicRevision: 3,
    hasConflict: false,
    relation: 'none',
    noteTextId: null,
  }),
  conflictDeclaredBody({
    declarationId: ID,
    topicId: ID,
    submissionId: USER,
    topicRevision: 3,
    hasConflict: true,
    relation: 'family',
    noteTextId: COMPANY,
  }),
  ...(['take', 'rework', 'reject', 'escalate'] as const).map((kind) =>
    topicDecisionBody({
      kind,
      topicId: ID,
      submissionId: USER,
      decisionId: COMPANY,
      declarationId: ID,
      commentTextId: kind === 'take' ? null : COMPANY,
      seen: { mode: 'not_ai_assessed', scoreId: null, band: null, flags: [] },
      from: { stage: 'with_curator', state: 'active', escalated: false },
      to: {
        stage: kind === 'take' ? 'department_review' : 'with_curator',
        state: kind === 'rework' ? 'returned' : kind === 'reject' ? 'rejected' : 'active',
        escalated: kind === 'escalate',
      },
      revision: 4,
      rejectionReasonId: kind === 'reject' ? ID : null,
      escalationId: kind === 'escalate' ? ID : null,
      dueAt: kind === 'escalate' ? AT : null,
    }),
  ),
  topicDecisionBody({
    kind: 'take',
    topicId: ID,
    submissionId: USER,
    decisionId: COMPANY,
    declarationId: ID,
    commentTextId: null,
    seen: { mode: 'ai', scoreId: ID, band: 'workable', flags: ['low_confidence', 'stale.score'] },
    from: { stage: 'with_curator', state: 'active', escalated: true },
    to: { stage: 'department_review', state: 'active', escalated: false },
    revision: 6,
  }),
  escalationResolvedBody({
    escalationId: ID,
    topicId: ID,
    submissionId: USER,
    decisionId: COMPANY,
    resolution: 'reject',
  }),
  meetingMarkedBody({
    markId: ID,
    topicId: ID,
    submissionId: USER,
    topicRevision: 7,
    heldOn: '2026-12-11',
  }),
  ...([true, false] as const).map((reroutingRequired) =>
    topicResubmittedBody({
      topicId: ID,
      submissionId: USER,
      cardVersionId: COMPANY,
      cardVersion: 2,
      reroutingRequired,
      before: { stage: 'with_curator', state: 'returned', companyId: COMPANY, cardVersionId: ID },
      companyId: COMPANY,
      toStage: reroutingRequired ? 'scored' : 'with_curator',
      revision: 5,
    }),
  ),
];

/** The registry labels of the read-lane views (READ_VIEWS keys may differ from their labels). */
const readLabels: string[] = Object.values(READ_VIEWS).map((v) => v.label);

describe('audit bodies (§F.0.1)', () => {
  it('has a builder for every decision action added after Stage 0, and a view for every read action', () => {
    const added = (Object.keys(AUDIT_ACTIONS) as AuditAction[]).filter((a) => !STAGE_0_ACTIONS.includes(a));
    expect(added.length).toBeGreaterThan(0);
    for (const action of added) {
      if (AUDIT_ACTIONS[action].lane === 'decision')
        expect(Object.keys(AUDIT_BODY_SPECS), action).toContain(action);
      else expect(readLabels, action).toContain(action);
    }
    for (const action of Object.keys(AUDIT_BODY_SPECS)) {
      expect(AUDIT_ACTIONS[action as AuditAction]?.lane, action).toBe('decision');
    }
    // A view key names one view; several views may share a label (topic.viewed: own_card and card).
    for (const [key, spec] of Object.entries(READ_VIEWS)) {
      expect(AUDIT_ACTIONS[spec.label as AuditAction]?.lane, key).toBe('read');
    }
    const views = Object.values(READ_VIEWS).map((v) => `${v.subjectType}/${v.view}`);
    expect(new Set(views).size, 'one subject type and view per key').toBe(views.length);
  });

  it('builds a body for every action with a spec', () => {
    const built = new Set(BODIES.map((b) => b.action));
    expect([...built].sort()).toEqual(Object.keys(AUDIT_BODY_SPECS).sort());
  });

  it.each(BODIES.map((b, i) => [`${b.action} #${i}`, b] as const))(
    '%s: keys equal the spec',
    (_name, body) => {
      const spec = AUDIT_BODY_SPECS[body.action as BodiedAction];
      expect(body.subject.type).toBe(spec.subjectType);
      expect(Object.keys(body.after).sort()).toEqual([...spec.after].sort());
      if (spec.before.length === 0) expect(body.before).toBeNull();
      else expect(Object.keys(body.before ?? {}).sort()).toEqual([...spec.before].sort());
    },
  );

  it.each(BODIES.map((b, i) => [`${b.action} #${i}`, b] as const))(
    '%s: passes the personal-data guard and the appendAudit checks',
    (_name, body) => {
      expect(() => assertNoPersonalData(body.before, 'before')).not.toThrow();
      expect(() => assertNoPersonalData(body.after, 'after')).not.toThrow();
      for (const role of [null, 'protocol_office'] as const) {
        const text = buildEntryBody({
          companyId: COMPANY,
          actor: { id: USER, role },
          requestId: 'req-audit-bodies',
          ...body,
        });
        const parsed = JSON.parse(text) as Record<string, unknown>;
        // The entry format does not change: exactly the ten body keys (§F.0.1).
        expect(Object.keys(parsed).sort()).toEqual(
          [
            'action',
            'actor_id',
            'actor_role',
            'after',
            'before',
            'company_id',
            'request_id',
            'subject_id',
            'subject_type',
            'v',
          ].sort(),
        );
        expect(parsed.v).toBe(AUDIT_ACTIONS[body.action].version);
      }
      // The system actor (the withdrawal request answered at once) passes too.
      expect(() =>
        buildEntryBody({ companyId: COMPANY, actor: { id: null, role: 'system' }, ...body }),
      ).not.toThrow();
    },
  );

  it('carries values, never text: IDs, enum codes, booleans, integers and timestamps', () => {
    for (const body of BODIES) {
      // An array holds codes too (routing.proposed: rule_ids).
      for (const value of [...Object.values(body.after), ...Object.values(body.before ?? {})].flat()) {
        const ok =
          value === null ||
          typeof value === 'boolean' ||
          (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) ||
          (typeof value === 'string' && /^[a-z0-9_.:-]+$|^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/i.test(value));
        expect(ok, `${body.action}: ${String(value)}`).toBe(true);
      }
    }
    expect(
      dsrReceivedBody({ requestId: ID, kind: 'access', dueAt: '2026-12-24T09:30:00+05:00' }).after.due_at,
    ).toBe('2026-12-24T04:30:00.000Z');
  });

  it('logs the intake steps by IDs, codes and counts: never the typed text, a card field or an answer', () => {
    const edited = cardEditedBody({
      submissionId: ID,
      cardDraftId: COMPANY,
      revision: 3,
      fallback: false,
      callId: null,
      language: 'kk',
      languageSource: 'author',
      fields: { amount_minor: '200000000', currency: 'USD', proposed_company_id: null },
      previous: {
        cardDraftId: USER,
        revision: 2,
        language: 'ru',
        languageSource: 'detected',
        fields: { amount_minor: '1500000000', currency: 'KZT', timeline_date: '2027-12-31' },
      },
    });
    // Entry version 2 (slice 1.3 review): the edit records the revision it replaced and the structured
    // values before and after, amounts as strings in minor units; never the free-text fields.
    expect(edited).toMatchObject({
      action: 'card.edited',
      before: {
        card_draft_id: USER,
        revision: 2,
        language: 'ru',
        language_source: 'detected',
        amount_minor: '1500000000',
        currency: 'KZT',
        proposed_company_id: null,
        timeline_date: '2027-12-31',
      },
      after: {
        origin: 'author',
        revision: 3,
        amount_minor: '200000000',
        currency: 'USD',
        proposed_company_id: null,
        timeline_date: null,
      },
    });
    expect(AUDIT_ACTIONS['card.edited'].version).toBe(2);
    expect(Object.keys(edited.after)).not.toContain('fields');
    expect(Object.keys(edited.after)).not.toContain('title');
    expect(submissionProcessingStartedBody({ submissionId: ID })).toMatchObject({
      action: 'submission.processing_started',
      before: { state: 'draft' },
      after: { submission_id: ID, state: 'processing' },
    });
    expect(submissionClarificationRequestedBody({ submissionId: ID })).toMatchObject({
      action: 'submission.clarification_requested',
      before: { state: 'processing' },
      after: { submission_id: ID, state: 'awaiting_clarification' },
    });
    expect(submissionReadyBody({ submissionId: ID, before: 'processing' })).toMatchObject({
      before: { state: 'processing' },
      after: { state: 'awaiting_confirmation' },
    });
    expect(submissionTextAddedBody({ submissionId: ID, segmentCount: 2 }).after).toEqual({
      submission_id: ID,
      segment_count: 2,
    });
  });

  it('binds a canonical text to the hash of its original (content.canonical_written version 2)', () => {
    const body = canonicalWrittenBody({
      textId: ID,
      topicId: ID,
      submissionId: USER,
      cardVersionId: COMPANY,
      field: 'summary',
      locale: 'en',
      sourceSha256: 'b'.repeat(64),
    });
    expect(body.after).toMatchObject({ source_sha256: 'b'.repeat(64), engine: 'human', field: 'summary' });
    expect(AUDIT_ACTIONS['content.canonical_written'].version).toBe(2);
  });

  it('records a received request as open and a closed one as the outcome, from open', () => {
    expect(dsrReceivedBody({ requestId: ID, kind: 'withdrawal', dueAt: null }).after.status).toBe('open');
    const refused = dsrClosedBody({
      requestId: ID,
      kind: 'access',
      outcome: 'refused',
      refusalReasonId: COMPANY,
      before: 'open',
      dueAt: null,
    });
    // Entry version 2 (slice 1.3 review): the dictionary reason's ID; the reply stays out of the log.
    expect(refused).toMatchObject({
      action: 'dsr.refused',
      before: { status: 'open' },
      after: { status: 'refused', refusal_reason_id: COMPANY },
    });
    expect(AUDIT_ACTIONS['dsr.refused'].version).toBe(2);
    expect(
      Object.keys(
        dsrClosedBody({ requestId: ID, kind: 'access', outcome: 'answered', before: 'open', dueAt: null })
          .after,
      ),
    ).not.toContain('refusal_reason_id');
  });
});
