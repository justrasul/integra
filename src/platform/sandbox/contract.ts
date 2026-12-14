import { z } from 'zod';
import { locatorSchema } from '../locator';

// The contract between the worker and the Python sandbox (docs/plans/stage-1.md §D.2 "SandboxRunner",
// §E.3). The worker writes `request.json` and the input into the job's spool directory; the sandbox writes
// `result.json`. Node validates every result with these schemas and the caps in the request's limits
// before anything is stored.
//
// Slice 1.1 places the contract here, a platform leaf that documents, stt and scoring all use without
// importing each other (§D.1). Slice 1.9 completes the per-task fields, generates the JSON Schema files
// under contracts/sandbox/ for the Python side and adds the drift check (`pnpm contracts:check`). Every
// object is strict: an unknown key is a contract violation, not something to ignore.

export const SANDBOX_CONTRACT_VERSION = 1 as const;

export const SANDBOX_TASK_KINDS = [
  // Spike and smoke task (slice 1.1a): the entry point echoes a UTF-8 text file back as one chunk. No
  // product path schedules it; slice 1.9 decides whether it stays as the sandbox's smoke task.
  'echo',
  'detect',
  'pdf.extract',
  'office.render_extract',
  'xlsx.extract',
  'image.ocr',
  'audio.transcribe',
  'text.embed',
] as const;
export type SandboxTaskKind = (typeof SANDBOX_TASK_KINDS)[number];

const sha256 = z.string().regex(/^[0-9a-f]{64}$/, 'a lower-case hex SHA-256');
const count = z.number().int().min(0);
const positive = z.number().int().min(1);
const jobId = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, 'a lower-case UUID');

/** A file the worker placed in the job's spool directory. The name is the worker's, never the uploader's. */
export const spoolFileRefSchema = z.strictObject({
  name: z.string().regex(/^[a-z0-9_.-]{1,64}$/),
  sizeBytes: count,
  sha256,
});
export type SpoolFileRef = z.infer<typeof spoolFileRefSchema>;

/** Process limits (rlimits and a wall clock) and the output caps a result must respect (§E.3). */
export const sandboxLimitsSchema = z.strictObject({
  wallClockMs: positive,
  cpuSeconds: positive,
  memoryBytes: positive,
  maxFileBytes: positive,
  maxOpenFiles: positive,
  maxOutputBytes: positive,
  maxSegments: positive,
  maxSegmentChars: positive,
});
export type SandboxLimits = z.infer<typeof sandboxLimitsSchema>;

const fileInput = z.strictObject({ file: spoolFileRefSchema });
const contentLanguage = z.enum(['kk', 'ru', 'en']);

export const SANDBOX_INPUTS = {
  echo: fileInput,
  detect: fileInput,
  'pdf.extract': fileInput,
  'office.render_extract': fileInput,
  'xlsx.extract': fileInput,
  'image.ocr': fileInput,
  'audio.transcribe': z.strictObject({
    file: spoolFileRefSchema,
    languageHints: z.array(contentLanguage).max(3),
  }),
  'text.embed': z.strictObject({
    mode: z.enum(['query', 'passage']),
    texts: z
      .array(z.strictObject({ label: z.string().regex(/^[A-Za-z0-9_.:-]{1,64}$/), text: z.string().min(1) }))
      .min(1),
  }),
} as const satisfies Record<SandboxTaskKind, z.ZodType>;
export type SandboxInput<K extends SandboxTaskKind> = z.infer<(typeof SANDBOX_INPUTS)[K]>;

const flag = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/);
/** Most flags on one extraction or one chunk: flags are codes, so a technical bound (review of 1.1a). */
export const MAX_FLAGS = 32;
const flags = z.array(flag).max(MAX_FLAGS);
const engineName = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.+-]{0,63}$/);

/**
 * Text the sandbox extracted or transcribed: well-formed (no lone surrogate, which would be stored as
 * U+FFFD without notice) and without NUL, which PostgreSQL refuses in text, so one such result would
 * fail its job on every retry (review of slice 1.1a). Either is a contract violation.
 */
const contentText = z
  .string()
  .refine((s) => s.isWellFormed() && !s.includes('\u0000'), 'well-formed text without NUL');

const chunk = z.strictObject({
  ordinal: positive,
  locator: locatorSchema,
  text: contentText,
  hidden: z.boolean(),
  flags,
});

const extraction = z.strictObject({
  parser: engineName,
  parserVersion: engineName,
  ocr: z.strictObject({ engine: engineName, version: engineName }).optional(),
  pageCount: count,
  flags,
  chunks: z.array(chunk),
});

export const SANDBOX_OUTPUTS = {
  echo: extraction,
  detect: z.strictObject({
    detectedType: z.string().regex(/^[a-z]+\/[a-z0-9.+-]+$/),
    flags,
  }),
  'pdf.extract': extraction,
  'office.render_extract': extraction,
  'xlsx.extract': extraction,
  'image.ocr': extraction,
  'audio.transcribe': z.strictObject({
    engine: engineName,
    engineVersion: engineName,
    modelSha256: sha256,
    languages: z.array(contentLanguage),
    durationMs: count,
    segments: z.array(
      z.strictObject({
        startMs: count,
        endMs: count,
        text: contentText,
        confidence: z.number().min(0).max(1),
        language: contentLanguage.nullable(),
      }),
    ),
  }),
  'text.embed': z.strictObject({
    model: engineName,
    modelSha256: sha256,
    dimensions: z.literal(1024),
    vectors: z.array(z.array(z.number()).length(1024)),
  }),
} as const satisfies Record<SandboxTaskKind, z.ZodType>;
export type SandboxOutput<K extends SandboxTaskKind> = z.infer<(typeof SANDBOX_OUTPUTS)[K]>;

/** Why a task produced no output. Codes only: no message text crosses back from the sandbox. */
export const SANDBOX_FAILURES = [
  'timeout',
  'output_cap',
  'resource_limit',
  'unsupported_type',
  'encrypted',
  'corrupt',
  'model_hash_mismatch',
  'contract_violation',
  'internal_error',
] as const;
export type SandboxFailure = (typeof SANDBOX_FAILURES)[number];

export type SandboxResult<K extends SandboxTaskKind> =
  | { status: 'ok'; kind: K; output: SandboxOutput<K> }
  | { status: 'failed'; kind: K; reason: SandboxFailure };

/** request.json */
export function sandboxRequestSchema<K extends SandboxTaskKind>(kind: K) {
  return z.strictObject({
    v: z.literal(SANDBOX_CONTRACT_VERSION),
    jobId,
    kind: z.literal(kind),
    input: SANDBOX_INPUTS[kind],
    limits: sandboxLimitsSchema,
  });
}

/** result.json */
export function sandboxResultSchema<K extends SandboxTaskKind>(kind: K) {
  return z.discriminatedUnion('status', [
    z.strictObject({
      v: z.literal(SANDBOX_CONTRACT_VERSION),
      jobId,
      kind: z.literal(kind),
      status: z.literal('ok'),
      output: SANDBOX_OUTPUTS[kind],
    }),
    z.strictObject({
      v: z.literal(SANDBOX_CONTRACT_VERSION),
      jobId,
      kind: z.literal(kind),
      status: z.literal('failed'),
      reason: z.enum(SANDBOX_FAILURES),
    }),
  ]);
}

/**
 * Applies the output caps of `limits` to a valid result: too many segments or chunks, a segment longer
 * than allowed, or more text than maxOutputBytes in total turns the result into `failed: output_cap`.
 */
export function enforceOutputCaps<K extends SandboxTaskKind>(
  result: SandboxResult<K>,
  limits: SandboxLimits,
): SandboxResult<K> {
  if (result.status !== 'ok') return result;
  const out = result.output as Record<string, unknown>;
  const texts: string[] = [];
  if (Array.isArray(out.chunks)) for (const c of out.chunks as { text: string }[]) texts.push(c.text);
  if (Array.isArray(out.segments)) for (const s of out.segments as { text: string }[]) texts.push(s.text);
  const capped: SandboxResult<K> = { status: 'failed', kind: result.kind, reason: 'output_cap' };
  if (texts.length > limits.maxSegments) return capped;
  let bytes = 0;
  for (const t of texts) {
    if (t.length > limits.maxSegmentChars) return capped;
    bytes += Buffer.byteLength(t, 'utf8');
    if (bytes > limits.maxOutputBytes) return capped;
  }
  return result;
}
