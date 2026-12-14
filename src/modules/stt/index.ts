// Speech-to-text module (docs/plans/stage-1.md §D.1, §D.2 "SttEngine"). Depends on no other module.
// Slice 1.1a: the port and FixedSttEngine only; slice 1.11 adds the sandbox engine and the fake.

export { FIXED_TRANSCRIPT_DURATION_MS, FIXED_TRANSCRIPT_TEXT, FixedSttEngine } from './fixed';
export type { ContentLanguage, SttEngine, Transcript } from './port';
