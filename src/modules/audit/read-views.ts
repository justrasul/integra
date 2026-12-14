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

export interface ReadViewSpec {
  subjectType: string;
  view: string;
}

export const READ_VIEWS = {
  // Office → Requests: subject_id is the company ID of the scope.
  'dsr.register_viewed': { subjectType: 'dsr_register', view: 'list' },
  // One request opened: subject_id is the request ID.
  'dsr.viewed': { subjectType: 'data_subject_request', view: 'detail' },
  // The author's own topic page: subject_id is the topic ID.
  'topic.viewed': { subjectType: 'topic', view: 'own_card' },
  // The segment viewer: the typed text of a submission (subject_id: the submission ID); the attachment
  // subject type is added by the slice that extracts documents (1.9, §F.0.2).
  'topic.sources_viewed': { subjectType: 'submission', view: 'segments' },
  // The routing queue (a list): subject_id is the company ID of the scope.
  'routing.queue_viewed': { subjectType: 'routing_queue', view: 'list' },
} as const satisfies Partial<Record<AuditAction, ReadViewSpec>>;

export type ReadView = keyof typeof READ_VIEWS;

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
  if (AUDIT_ACTIONS[view].lane !== 'read') throw new Error(`${view} is not a read-lane label`);
  const spec = READ_VIEWS[view];
  await recordRead(tx, {
    companyId: subject.companyId,
    actorRole: subject.actorRole,
    subjectType: spec.subjectType,
    subjectId: subject.id,
    scope: `${spec.view}:${reach}`,
    requestId: subject.requestId ?? null,
  });
}
