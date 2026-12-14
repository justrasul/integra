// Audit module (ADR 0007, skill `audit-log`): the only way to write to the audit log.

export { AUDIT_ACTIONS, type AuditAction, type AuditActionSpec, isAuditAction } from './actions';
export { type AppendAuditInput, type AppendedEntry, type AuditActorRole, appendAudit } from './append';
export { CanonicalJsonError, canonicalize, type JsonValue } from './canonical';
export {
  type Checkpoint,
  type CheckpointHead,
  type CheckpointReadBatch,
  createCheckpoint,
} from './checkpoint';
export { AuditInputError, assertNoPersonalData } from './guard';
export { SHORT_CODE_BITS, shortCode } from './hashing';
export { type AuditEntrySummary, type ListEntriesOptions, listEntries } from './queries';
export { type RecordReadInput, recordRead, type SealedReadBatch, sealPendingReadBatches } from './reads';
export { type VerifyNowOptions, type VerifyNowResult, verifyNow } from './verify';
export {
  type AnchorRecord,
  FilesystemWitness,
  type TimestampAuthority,
  type Witness,
  type WitnessResult,
  type WriteOnceObjectStore,
} from './witness';
