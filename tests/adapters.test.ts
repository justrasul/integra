import { describe, expect, it } from 'vitest';
import {
  ADAPTER_PORT_NAMES,
  ADAPTER_PORTS,
  AdapterConfigError,
  type Deployment,
  readAdapters,
  selectAdapters,
  TEST_DOUBLE_DEPLOYMENTS,
} from '../src/platform/adapters';

// Adapter selection (docs/plans/stage-1.md §D.2; unit, runs here). Production refuses `fake`, `fixed`,
// `replay` and the file-system object store; so does staging (allow-list of development, test and demo,
// security check SEC-F02). Only the variables passed in are read.

const REAL: Record<string, string> = {
  OBJECT_STORE_ADAPTER: 's3',
  ANTIVIRUS_ADAPTER: 'clamd',
  SANDBOX_ADAPTER: 'spool',
  STT_ADAPTER: 'sandbox',
  LLM_ADAPTER: 'none',
  EMBEDDER_ADAPTER: 'sandbox',
  TRANSLATOR_ADAPTER: 'none',
};

const PRODUCTION_LIKE: Deployment[] = ['staging', 'production'];

describe('adapter selection', () => {
  it('takes the doubles by default in development, test and demo', () => {
    for (const d of TEST_DOUBLE_DEPLOYMENTS) {
      expect(selectAdapters(d, {})).toEqual({
        objectStore: 'fs',
        antivirus: 'fake',
        sandbox: 'fake',
        stt: 'fake',
        llm: 'replay',
        embedder: 'hashing',
        translator: 'none',
      });
    }
  });

  it('accepts the real adapters everywhere', () => {
    for (const d of [...TEST_DOUBLE_DEPLOYMENTS, ...PRODUCTION_LIKE]) {
      expect(readAdapters(d, REAL).problems).toEqual([]);
    }
  });

  it.each(PRODUCTION_LIKE)('%s refuses every test double and the file-system store', (d) => {
    for (const port of ADAPTER_PORT_NAMES) {
      for (const value of ADAPTER_PORTS[port].local) {
        const variable = ADAPTER_PORTS[port].variable;
        const { problems, selection } = readAdapters(d, { ...REAL, [variable]: value });
        expect(problems, `${variable}=${value}`).toEqual([
          { code: 'test_double_refused', port, variable, value },
        ]);
        expect(selection[port]).toBeUndefined();
      }
    }
  });

  it('takes the process sandbox in development and test only, not in demo (review of slice 1.1a)', () => {
    for (const d of ['development', 'test'] as Deployment[]) {
      expect(readAdapters(d, { SANDBOX_ADAPTER: 'process' })).toMatchObject({
        selection: { sandbox: 'process' },
        problems: [],
      });
    }
    const demo = readAdapters('demo', { SANDBOX_ADAPTER: 'process' });
    expect(demo.problems).toEqual([
      { code: 'dev_test_adapter_refused', port: 'sandbox', variable: 'SANDBOX_ADAPTER', value: 'process' },
    ]);
    expect(demo.selection.sandbox).toBeUndefined();
    expect(() => selectAdapters('demo', { SANDBOX_ADAPTER: 'process' })).toThrow(
      'SANDBOX_ADAPTER=process is allowed only in development, test',
    );
    // The other local adapters stay allowed in demo.
    expect(readAdapters('demo', { SANDBOX_ADAPTER: 'fake', STT_ADAPTER: 'fixed' }).problems).toEqual([]);
  });

  it('names fake, fixed, replay and fs among the refused values', () => {
    const local = ADAPTER_PORT_NAMES.flatMap((p) => [...ADAPTER_PORTS[p].local]);
    for (const v of ['fake', 'fixed', 'replay', 'fs']) expect(local).toContain(v);
  });

  it('has no default in production except the ones that send nothing anywhere', () => {
    const { selection, problems } = readAdapters('production', {});
    expect(selection).toEqual({ llm: 'none', translator: 'none' });
    expect(problems.map((p) => p.code === 'adapter_not_configured' && p.port).sort()).toEqual(
      ['antivirus', 'embedder', 'objectStore', 'sandbox', 'stt'].sort(),
    );
  });

  it('refuses an unknown value in every deployment', () => {
    for (const d of [...TEST_DOUBLE_DEPLOYMENTS, ...PRODUCTION_LIKE]) {
      const { problems } = readAdapters(d, { ...REAL, OBJECT_STORE_ADAPTER: 'minio' });
      expect(problems).toEqual([
        { code: 'adapter_unknown', port: 'objectStore', variable: 'OBJECT_STORE_ADAPTER', value: 'minio' },
      ]);
    }
  });

  it('accepts SANDBOX_ALLOW_UNISOLATED only in development', () => {
    expect(readAdapters('development', { SANDBOX_ALLOW_UNISOLATED: '1' }).problems).toEqual([]);
    expect(readAdapters('development', { SANDBOX_ALLOW_UNISOLATED: '0' }).problems).toEqual([]);
    for (const d of ['test', 'demo', 'staging', 'production'] as Deployment[]) {
      expect(readAdapters(d, { ...REAL, SANDBOX_ALLOW_UNISOLATED: '1' }).problems).toEqual([
        { code: 'unisolated_sandbox_refused', variable: 'SANDBOX_ALLOW_UNISOLATED' },
      ]);
    }
  });

  it('throws one error that lists every problem, without other environment values', () => {
    const error = (() => {
      try {
        selectAdapters('production', {
          ...REAL,
          STT_ADAPTER: 'fixed',
          LLM_ADAPTER: 'replay',
          AUTH_SECRET: 'x'.repeat(40),
        });
      } catch (e) {
        return e;
      }
      return null;
    })();
    expect(error).toBeInstanceOf(AdapterConfigError);
    const message = (error as AdapterConfigError).message;
    expect(message).toContain('STT_ADAPTER=fixed');
    expect(message).toContain('LLM_ADAPTER=replay');
    expect(message).not.toContain('x'.repeat(40));
    expect((error as AdapterConfigError).problems).toHaveLength(2);
  });

  it('ignores surrounding blanks and treats an empty value as unset', () => {
    expect(readAdapters('production', { ...REAL, LLM_ADAPTER: '  ' }).selection.llm).toBe('none');
    expect(readAdapters('production', { ...REAL, OBJECT_STORE_ADAPTER: ' s3 ' }).selection.objectStore).toBe(
      's3',
    );
  });
});
