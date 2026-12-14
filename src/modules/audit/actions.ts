// Registry of every audit action (ADR 0007, skill `audit-log`). An action code never changes meaning;
// a new body shape is a new `version`. `lane` says where the event goes: decisions are hash-chained
// synchronously; reads are sealed in Merkle batches later.

export interface AuditActionSpec {
  version: number;
  lane: 'decision' | 'read';
}

export const AUDIT_ACTIONS = {
  // Sign-in and account security (subject: user)
  'auth.signed_in': { version: 1, lane: 'decision' },
  'auth.sign_in_failed': { version: 1, lane: 'decision' },
  'auth.signed_out': { version: 1, lane: 'decision' },
  'auth.two_factor_enabled': { version: 1, lane: 'decision' },
  'auth.two_factor_disabled': { version: 1, lane: 'decision' },
  'auth.passkey_added': { version: 1, lane: 'decision' },
  'auth.passkey_removed': { version: 1, lane: 'decision' },
  'auth.password_changed': { version: 1, lane: 'decision' },
  // Written by database triggers in the changing transaction (20261212170000_account_audit.sql).
  'auth.session_ended': { version: 1, lane: 'decision' },
  'auth.backup_codes_changed': { version: 1, lane: 'decision' },
  'auth.passkey_renamed': { version: 1, lane: 'decision' },

  // Access codes for authors (subject: access_code)
  'access_code.issued': { version: 1, lane: 'decision' },
  'access_code.redeemed': { version: 1, lane: 'decision' },
  'access_code.revoked': { version: 1, lane: 'decision' },
  'access_code.locked': { version: 1, lane: 'decision' },
  // A counted wrong guess below the lock-out threshold (20261212190000_access_attempt_audit.sql).
  'access_code.attempt_failed': { version: 1, lane: 'decision' },

  // People and access (subject: user, membership, consent)
  'user.created': { version: 1, lane: 'decision' },
  'user.locale_changed': { version: 1, lane: 'decision' },
  'user.blocked': { version: 1, lane: 'decision' },
  'membership.granted': { version: 1, lane: 'decision' },
  'membership.ended': { version: 1, lane: 'decision' },
  'consent.recorded': { version: 1, lane: 'decision' },
  'consent.withdrawn': { version: 1, lane: 'decision' },
  // Data-subject requests (subject: data_subject_request; body fields in bodies.ts, plan §F.0.1). The
  // two read-lane labels name views in read-views.ts (§F.0.2); the read events themselves carry
  // subject_type and scope, not the label.
  'dsr.received': { version: 1, lane: 'decision' },
  'dsr.answered': { version: 1, lane: 'decision' },
  // Version 2 since the slice 1.3 review: refusal_reason_id in `after`.
  'dsr.refused': { version: 2, lane: 'decision' },
  'dsr.register_viewed': { version: 1, lane: 'read' },
  'dsr.viewed': { version: 1, lane: 'read' },

  // Topics (subject: topic; body fields in bodies.ts, plan §F.0.1). topic.registered is the author's, on
  // the submission company's chain; topic.assessed is the system's (the scoring job), on the topic
  // company's chain, registered for tema_worker in audit.writer_actions (20261214190000).
  'topic.registered': { version: 1, lane: 'decision' },
  'topic.assessed': { version: 1, lane: 'decision' },
  // Slice 1.4: the system's routing proposal for a scored topic, on the topic company's chain,
  // registered for tema_worker in audit.writer_actions (20261214231000_routing.sql).
  'routing.proposed': { version: 1, lane: 'decision' },
  // Slice 1.4, the human funnel (body fields in bodies.ts): staff moves on the topic's current company
  // chain (routing: the company after the move), the author's resubmission on the submission company's
  // chain. Comments, notes and canonical texts never enter a body: their content text IDs do.
  'topic.routed': { version: 1, lane: 'decision' },
  'topic.rerouted': { version: 1, lane: 'decision' },
  // Version 2 (slice 1.4 review): adds source_sha256 (bodies.ts).
  'content.canonical_written': { version: 2, lane: 'decision' },
  'conflict.declared': { version: 1, lane: 'decision' },
  'topic.taken': { version: 1, lane: 'decision' },
  'topic.returned': { version: 1, lane: 'decision' },
  'topic.rejected': { version: 1, lane: 'decision' },
  'topic.escalated': { version: 1, lane: 'decision' },
  'topic.escalation_resolved': { version: 1, lane: 'decision' },
  'topic.resubmitted': { version: 1, lane: 'decision' },

  // Intake (subject: submission; body fields in bodies.ts, plan §F.0.1): the author's steps before a
  // topic exists, on the submission company's chain, role `author`. Never the typed text: counts, IDs,
  // field codes and catalog keys only.
  'submission.created': { version: 1, lane: 'decision' },
  'submission.text_added': { version: 1, lane: 'decision' },
  'card.drafted': { version: 1, lane: 'decision' },
  // Version 2 since the slice 1.3 review: `before` and the structured values.
  'card.edited': { version: 2, lane: 'decision' },
  'clarification.asked': { version: 1, lane: 'decision' },
  'clarification.answered': { version: 1, lane: 'decision' },
  'submission.processing_started': { version: 1, lane: 'decision' },
  'submission.clarification_requested': { version: 1, lane: 'decision' },
  'submission.ready_for_confirmation': { version: 1, lane: 'decision' },
  // Read-lane labels of slice 1.3 (§F.0.2; views in read-views.ts): the author's own topic page, the
  // segment viewer and the protocol office's routing queue.
  'topic.viewed': { version: 1, lane: 'read' },
  'topic.sources_viewed': { version: 1, lane: 'read' },
  'routing.queue_viewed': { version: 1, lane: 'read' },
  'decision.queue_viewed': { version: 1, lane: 'read' },
  // Read-lane labels of slice 1.4 (§F.0.2; views in read-views.ts): the author's identity on a staff
  // screen, the parties at the conflict step (written by tema.conflict_parties itself) and the sources
  // on the card review before confirmation. The staff topic view keeps the label topic.viewed (view
  // `card`); the log extract keeps audit.log_viewed (view `log`, written by audit.topic_extract).
  'topic.author_viewed': { version: 1, lane: 'read' },
  'topic.parties_viewed': { version: 1, lane: 'read' },
  'submission.sources_viewed': { version: 1, lane: 'read' },
  // Slice 1.5: a "meeting held" mark (body in bodies.ts, on the topic's current company chain), and the
  // read-lane labels of the Today screen and the registry, two lists (§F.0.2; views in read-views.ts).
  'topic.meeting_marked': { version: 1, lane: 'decision' },
  'dashboard.viewed': { version: 1, lane: 'read' },
  'registry.viewed': { version: 1, lane: 'read' },

  // Dictionaries (subject_type = dictionary kind: company, business_line, department, stage, sla,
  // rejection_reason)
  // Version 2 (2026-12-12): the label is bound as label_sha256 (version 1 had label_changed: true).
  // Business lines also bind their routing keywords as keywords_sha256 (slice 1.4, 2026-12-14): an
  // added key for a new column, so the version stays 2.
  'dictionary.created': { version: 2, lane: 'decision' },
  'dictionary.updated': { version: 2, lane: 'decision' },
  'dictionary.deactivated': { version: 1, lane: 'decision' },
  'dictionary.reactivated': { version: 1, lane: 'decision' },

  // Versioned settings (subject: config_version)
  'config.proposed': { version: 1, lane: 'decision' },
  'config.approved': { version: 1, lane: 'decision' },

  // The log itself
  'audit.chain_verified': { version: 1, lane: 'decision' },
  'audit.checkpoint_created': { version: 1, lane: 'decision' },
  'audit.log_viewed': { version: 1, lane: 'read' },

  // Seed and system bootstrap (fictional data only; refused in production)
  'system.seeded': { version: 1, lane: 'decision' },
} as const satisfies Record<string, AuditActionSpec>;

export type AuditAction = keyof typeof AUDIT_ACTIONS;

export function isAuditAction(code: string): code is AuditAction {
  return Object.hasOwn(AUDIT_ACTIONS, code);
}
