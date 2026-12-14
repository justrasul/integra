import { type Action, ForbiddenError } from '@/modules/access/policy';
import { ConflictError, DomainError } from '@/platform/errors';
import { sqlState } from './topic-row';

// The refusals of the slice 1.4 topic functions and guards (20261214231100_decisions.sql, header
// "Errors") as catalog codes. A refusal the domain code is built to avoid (a declaration or decision in
// someone else's name, a comment or note that is not the record's own, an escalation that does not
// match its decision) is a programming error and is rethrown as the driver's error. Internal.

/** Maps a decision, declaration or resubmission refusal; rethrows anything else. */
export function mapTopicError(error: unknown, action: Action): never {
  switch (sqlState(error)) {
    case 'TT025':
    case 'TK008':
      throw new ConflictError();
    case 'TK002':
      throw new DomainError('errors.decision.declaration_required');
    case 'TK003':
      throw new DomainError('errors.decision.conflict_declared');
    case 'TK004':
    case 'TL001':
      throw new ForbiddenError(action);
    case 'TK005':
      throw new DomainError('errors.decision.not_open');
    case 'TK006':
      throw new DomainError('errors.decision.reason_not_allowed');
    case 'TK010':
      throw new ConflictError('errors.decision.assessment_changed');
    case 'TL002':
    case 'TL003':
      throw new DomainError('errors.not_found');
    case 'TT027':
      throw new DomainError('errors.resubmit.not_returned');
    case 'TT019':
    case 'TS003':
      throw new DomainError('errors.consent.personal_data_required');
    case 'TT004':
      throw new DomainError('errors.dictionary.reference_inactive', { field: 'proposed_company_id' });
    default:
      throw error;
  }
}
