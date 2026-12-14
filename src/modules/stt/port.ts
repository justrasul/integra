import type { SpoolFileRef } from '@/platform/sandbox/contract';

// The SttEngine port (docs/plans/stage-1.md §D.2 "SttEngine"). First, minimal version (slice 1.1a, for
// the walking skeleton's FixedSttEngine); slice 1.11 adds SandboxSttEngine and FakeSttEngine and
// completes it. Transcription runs in the sandbox and never crosses the border: raw audio never goes
// to a foreign API (CLAUDE.md invariant).

export type ContentLanguage = 'kk' | 'ru' | 'en';

export interface Transcript {
  engine: string;
  engineVersion: string;
  modelSha256: string;
  languages: ContentLanguage[];
  durationMs: number;
  segments: {
    startMs: number;
    endMs: number;
    text: string;
    confidence: number;
    language: ContentLanguage | null;
  }[];
}

export interface SttEngine {
  /** True for every engine of Stage 1: quality on Kazakh and mixed speech is not measured (§N item 5). */
  readonly provisional: boolean;
  transcribe(
    audio: SpoolFileRef,
    o: { languageHints: readonly ContentLanguage[]; signal: AbortSignal },
  ): Promise<Transcript>;
}
