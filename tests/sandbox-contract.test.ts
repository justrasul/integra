import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { MAX_FLAGS, sandboxResultSchema } from '@/platform/sandbox/contract';

// The sandbox contract's checks on what comes back (src/platform/sandbox/contract.ts; review of slice
// 1.1a). A result that passes here is stored as it is, so text that PostgreSQL refuses or silently
// changes must fail here, as a contract violation, and not later on every retry of the job.

function echoResult(text: string, flags: string[] = [], chunkFlags: string[] = []) {
  return {
    v: 1,
    jobId: randomUUID(),
    kind: 'echo',
    status: 'ok',
    output: {
      parser: 'echo',
      parserVersion: '1',
      pageCount: 1,
      flags,
      chunks: [
        { ordinal: 1, locator: { kind: 'typed', paragraph: 1 }, text, hidden: false, flags: chunkFlags },
      ],
    },
  };
}

function transcriptResult(text: string) {
  return {
    v: 1,
    jobId: randomUUID(),
    kind: 'audio.transcribe',
    status: 'ok',
    output: {
      engine: 'fixed',
      engineVersion: '1',
      modelSha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      languages: ['en'],
      durationMs: 1000,
      segments: [{ startMs: 0, endMs: 1000, text, confidence: 1, language: 'en' }],
    },
  };
}

describe('sandbox contract: extracted text and flags', () => {
  const echo = sandboxResultSchema('echo');
  const audio = sandboxResultSchema('audio.transcribe');

  it('accepts ordinary text in any script, emoji (surrogate pairs) included', () => {
    expect(echo.safeParse(echoResult('Fictional proposal: сменный журнал, ауысым 🙂')).success).toBe(true);
    expect(audio.safeParse(transcriptResult('Fictional transcript 🙂')).success).toBe(true);
  });

  it('refuses NUL, which PostgreSQL refuses in text, in a chunk and in a segment', () => {
    expect(echo.safeParse(echoResult('before\u0000after')).success).toBe(false);
    expect(audio.safeParse(transcriptResult('before\u0000after')).success).toBe(false);
  });

  it('refuses a lone surrogate, which would be stored as U+FFFD without notice', () => {
    expect(echo.safeParse(echoResult('lone \ud800 surrogate')).success).toBe(false);
    expect(echo.safeParse(echoResult('lone \udc00 surrogate')).success).toBe(false);
    expect(audio.safeParse(transcriptResult('lone \ud800 surrogate')).success).toBe(false);
  });

  it(`refuses more than ${MAX_FLAGS} flags on an extraction or a chunk`, () => {
    const many = Array.from({ length: MAX_FLAGS + 1 }, (_, i) => `flag_${i}`);
    const enough = many.slice(0, MAX_FLAGS);
    expect(echo.safeParse(echoResult('x', enough, enough)).success).toBe(true);
    expect(echo.safeParse(echoResult('x', many)).success).toBe(false);
    expect(echo.safeParse(echoResult('x', [], many)).success).toBe(false);
  });
});
