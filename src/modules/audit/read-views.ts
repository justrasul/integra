import type { Executor } from '@/platform/db';
import type { RoleCode } from '@/platform/schema';
import { AUDIT_ACTIONS, type AuditAction } from './actions';
import { recordRead } from './reads';

// Read-lane views (docs/plans/stage-1.md §F.0.2). audit.read_events has no action column: a view is
// identified by subject_type plus scope, where scope is `<view>:<reach>`. This map is the only place that
// ties a registry label (an AUDIT_ACTIONS entry in the read lane) to its subject type and view, and
// recordView is the only way a screen records a read. List screens log the query once, for the company
// whose scope the query ran under; detail screens log each subject. Write the event before the content
// is returned: a failed write means nothing is shown.
//
// A key names one view; several views may share a label (slice 1.4: the author's own card and the staff
// card are both `topic.viewed`, told apart by the view). Views marked `writer: 'database'` are written by
// the SQL function that returns the content (tema.conflict_parties, audit.topic_extract), in the same
// statement: they are listed so that the audit screen can name them, and recordView refuses them.

export interface ReadViewSpec {
  /** The registry label the audit screen shows (an AUDIT_ACTIONS entry in the read lane). */
  label: AuditAction;
  subjectType: string;
  view: string;
  /** Who writes the event: recordView (`app`) or the SQL function that returns the content. */
  writer: 'app' | 'database';
}

export const READ_VIEWS = {
  // Office → Requests: subject_id is the company ID of the scope.
  'dsr.register_viewed': {
    label: 'dsr.register_viewed',
    subjectType: 'dsr_register',
    view: 'list',
    writer: 'app',
  },
  // One request opened: subject_id is the request ID.
  'dsr.viewed': { label: 'dsr.viewed', subjectType: 'data_subject_request', view: 'detail', writer: 'app' },
  // The author's own topic page: subject_id is the topic ID.
  'topic.viewed': { label: 'topic.viewed', subjectType: 'topic', view: 'own_card', writer: 'app' },
  // The staff topic view (slice 1.4): subject_id is the topic ID; the label stays topic.viewed.
  'topic.viewed.card': { label: 'topic.viewed', subjectType: 'topic', view: 'card', writer: 'app' },
  // The author's identity on a staff screen (slice 1.4, topic.read_author_identity).
  'topic.author_viewed': {
    label: 'topic.author_viewed',
    subjectType: 'topic',
    view: 'author_identity',
    writer: 'app',
  },
  // The parties at the conflict step: written by tema.conflict_parties (20261214231100_decisions.sql).
  'topic.parties_viewed': {
    label: 'topic.parties_viewed',
    subjectType: 'topic',
    view: 'conflict_parties',
    writer: 'database',
  },
  // A topic's log extract: written by audit.topic_extract (20261214231200_topic_extract.sql).
  'audit.log_viewed': { label: 'audit.log_viewed', subjectType: 'topic', view: 'log', writer: 'database' },
  // The segment viewer: the typed text of a submission (subject_id: the submission ID); the attachment
  // subject type is added by the slice that extracts documents (1.9, §F.0.2).
  'topic.sources_viewed': {
    label: 'topic.sources_viewed',
    subjectType: 'submission',
    view: 'segments',
    writer: 'app',
  },
  // The sources on the card review before confirmation (slice 1.4): subject_id is the submission ID.
  'submission.sources_viewed': {
    label: 'submission.sources_viewed',
    subjectType: 'submission',
    view: 'card_review',
    writer: 'app',
  },
  // The routing queue (a list): subject_id is the company ID of the scope.
  'routing.queue_viewed': {
    label: 'routing.queue_viewed',
    subjectType: 'routing_queue',
    view: 'list',
    writer: 'app',
  },
  'decision.queue_viewed': {
    label: 'decision.queue_viewed',
    subjectType: 'decision_queue',
    view: 'list',
    writer: 'app',
  },
  // Slice 1.5: the Today screen and the registry, lists: subject_id is the company ID of the scope.
  'dashboard.viewed': { label: 'dashboard.viewed', subjectType: 'dashboard', view: 'today', writer: 'app' },
  'registry.viewed': { label: 'registry.viewed', subjectType: 'registry', view: 'list', writer: 'app' },
} as const satisfies Record<string, ReadViewSpec>;

/** A view the application records with recordView. */
export type ReadView = {
  [K in keyof typeof READ_VIEWS]: (typeof READ_VIEWS)[K]['writer'] extends 'app' ? K : never;
}[keyof typeof READ_VIEWS];

/** The view a read event names (subject_type and the view part of its scope), or null for none. */
export function readViewOf(subjectType: string, scope: string | null): keyof typeof READ_VIEWS | null {
  const view = scope?.split(':')[0];
  for (const [key, spec] of Object.entries(READ_VIEWS)) {
    if (spec.subjectType === subjectType && spec.view === view) return key as keyof typeof READ_VIEWS;
  }
  return null;
}

/** How the actor reached the subject: through a company's scope, a subtree, or as its author. */
export type ReadReach = 'company' | 'subtree' | 'own';

export interface ReadSubject {
  /** Company whose scope the read ran under (the request's company, the list's company). */
  companyId: string;
  /** The subject ID: the record's ID, or for a list the company ID of the scope. */
  id: string;
  /** The role in which the actor reads. */
  actorRole: RoleCode | null;
  requestId?: string | null;
}

/** Records one view in the actor's transaction (open it with withActor). */
export async function recordView(
  tx: Executor,
  view: ReadView,
  subject: ReadSubject,
  reach: ReadReach,
): Promise<void> {
  const spec: ReadViewSpec = READ_VIEWS[view];
  if (AUDIT_ACTIONS[spec.label].lane !== 'read') throw new Error(`${view} is not a read-lane label`);
  if (spec.writer !== 'app') throw new Error(`${view} is written by the database function that reads it`);
  await recordRead(tx, {
    companyId: subject.companyId,
    actorRole: subject.actorRole,
    subjectType: spec.subjectType,
    subjectId: subject.id,
    scope: `${spec.view}:${reach}`,
    requestId: subject.requestId ?? null,
  });
}
