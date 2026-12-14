import type { SpoolFileRef } from '@/platform/sandbox/contract';
import type { ContentLanguage, SttEngine, Transcript } from './port';

// FixedSttEngine (docs/plans/stage-1.md §D.2 "SttEngine"; `STT_ADAPTER=fixed`): one fixed, fictional
// transcript whatever the bytes are. For end-to-end tests and the walking skeleton, where a recorder
// re-encodes the audio and its hash is not stable. It recognises nothing and says so: `provisional` is
// true, the engine name is `fixed`, and production start-up refuses it (src/platform/adapters.ts).

/** The fixed transcript: fictional, about no real person or company. */
export const FIXED_TRANSCRIPT_TEXT =
  'Fictional proposal: move the night shift handover to a shared checklist to save ten minutes a shift.';
export const FIXED_TRANSCRIPT_DURATION_MS = 4000;
/** No model is loaded; the hash of the empty string stands in for one. */
const NO_MODEL_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

export class FixedSttEngine implements SttEngine {
  readonly provisional = true;

  async transcribe(
    _audio: SpoolFileRef,
    o: { languageHints: readonly ContentLanguage[]; signal: AbortSignal },
  ): Promise<Transcript> {
    o.signal.throwIfAborted();
    return {
      engine: 'fixed',
      engineVersion: '1',
      modelSha256: NO_MODEL_SHA256,
      languages: ['en'],
      durationMs: FIXED_TRANSCRIPT_DURATION_MS,
      segments: [
        {
          startMs: 0,
          endMs: FIXED_TRANSCRIPT_DURATION_MS,
          text: FIXED_TRANSCRIPT_TEXT,
          confidence: 1,
          language: 'en',
        },
      ],
    };
  }
}
