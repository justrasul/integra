import * as fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { register } from '../src/instrumentation';
import { CoBrandConfigError, loadCoBrandPack, resetCoBrandForTests } from '../src/platform/cobrand';
import { resetEnvForTests } from '../src/platform/env';
import { logger } from '../src/platform/logger';
import { EXAMPLE_BRAND, examplePack, type Pack, writePack } from './helpers/cobrand-pack';

// Start-up behaviour of the co-brand pack (adversarial review, F1): a pack file the server may not
// read is reported like any other broken pack, and the start-up hook stops the process on every
// failure, not only on a CoBrandConfigError. Fictional brand only.
//
// Permission errors are simulated: these tests may run as root, which reads any file. A path added
// to `denied` makes the chosen file-system call fail with EACCES, as it does for the distroless
// nonroot user (uid 65532) when files were copied with mode 0600. One test also uses real
// permissions where the process is subject to them.

const { denied } = vi.hoisted(() => ({ denied: new Map<string, Set<string>>() }));

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  const guard =
    <A extends unknown[], R>(call: string, fn: (...args: A) => R) =>
    (...args: A): R => {
      const target = String(args[0]);
      if (denied.get(call)?.has(target)) {
        throw Object.assign(new Error(`EACCES: permission denied, ${call} '${target}'`), {
          code: 'EACCES',
          errno: -13,
          syscall: call,
          path: target,
        });
      }
      return fn(...args);
    };
  const wrapped = {
    readFileSync: guard('open', actual.readFileSync) as typeof actual.readFileSync,
    statSync: guard('stat', actual.statSync) as typeof actual.statSync,
    readdirSync: guard('scandir', actual.readdirSync) as typeof actual.readdirSync,
    realpathSync: guard('realpath', actual.realpathSync) as typeof actual.realpathSync,
  };
  return { ...actual, ...wrapped, default: { ...actual, ...wrapped } };
});

// The start-up hook registers the session preference and default locale sources first; that needs no
// database here.
vi.mock('@/modules/access', () => ({
  registerSessionPreferences: () => undefined,
  clientAddressConfig: () => ({}),
}));
vi.mock('@/modules/config', () => ({ registerSettingsDefaultLocale: () => undefined }));

function deny(call: 'open' | 'stat' | 'scandir' | 'realpath', file: string): void {
  const set = denied.get(call) ?? new Set<string>();
  set.add(fs.realpathSync(file));
  denied.set(call, set);
}

const saved = { dir: process.env.TEMA_COBRAND_DIR, runtime: process.env.NEXT_RUNTIME };
const packs: Pack[] = [];

function example(): Pack {
  const p = examplePack();
  packs.push(p);
  return p;
}

function setPackDir(dir: string | undefined): void {
  if (dir === undefined) delete process.env.TEMA_COBRAND_DIR;
  else process.env.TEMA_COBRAND_DIR = dir;
  resetEnvForTests();
  resetCoBrandForTests();
}

function loadError(dir: string): Error {
  try {
    loadCoBrandPack(dir);
  } catch (error) {
    expect(error).toBeInstanceOf(CoBrandConfigError);
    return error as Error;
  }
  throw new Error('the pack loaded');
}

beforeEach(() => {
  denied.clear();
  setPackDir(undefined);
});

afterEach(() => {
  denied.clear();
  if (saved.runtime === undefined) delete process.env.NEXT_RUNTIME;
  else process.env.NEXT_RUNTIME = saved.runtime;
  setPackDir(saved.dir);
  for (const p of packs.splice(0)) p.remove();
  vi.restoreAllMocks();
});

const HINT = /; make the directory 0555 and the files 0444$/;

describe('a pack file the server may not read', () => {
  it('is a CoBrandConfigError that names the logo, the error code and the fix', () => {
    const pack = example();
    deny('open', path.join(pack.dir, 'example-white.png'));
    const message = loadError(pack.dir).message;
    expect(message).toMatch(/^Invalid co-brand pack in TEMA_COBRAND_DIR=/);
    expect(message).toContain('logo.onDark "example-white.png" cannot be read (EACCES)');
    expect(message).toMatch(HINT);
  });

  it('is reported the same way when the file cannot even be examined', () => {
    const pack = example();
    deny('stat', path.join(pack.dir, 'example-navy.png'));
    expect(loadError(pack.dir).message).toContain('logo.onLight "example-navy.png" cannot be read (EACCES)');

    denied.clear();
    deny('realpath', path.join(pack.dir, 'example-navy.png'));
    expect(loadError(pack.dir).message).toContain('logo.onLight "example-navy.png" cannot be read (EACCES)');
  });

  it('covers cobrand.json and the directory itself', () => {
    const pack = example();
    deny('open', path.join(pack.dir, 'cobrand.json'));
    const json = loadError(pack.dir).message;
    expect(json).toContain('cobrand.json cannot be read (EACCES)');
    expect(json).toMatch(HINT);

    denied.clear();
    deny('scandir', pack.dir);
    const listing = loadError(pack.dir).message;
    expect(listing).toContain('the directory cannot be listed (EACCES)');
    expect(listing).toMatch(HINT);
  });

  // Real permissions: runs where they apply (CI's runner user); skipped for a process that reads
  // any file anyway (root with CAP_DAC_OVERRIDE).
  const probe = writePack({ name: EXAMPLE_BRAND }, { 'probe.png': 'x' });
  const probeFile = path.join(probe.dir, 'probe.png');
  fs.chmodSync(probeFile, 0o000);
  let permissionsApply = false;
  try {
    fs.readFileSync(probeFile);
  } catch {
    permissionsApply = true;
  }
  probe.remove();

  it.skipIf(!permissionsApply)('is refused with real file permissions too (mode 0000)', () => {
    const pack = example();
    fs.chmodSync(path.join(pack.dir, 'example-white.png'), 0o000);
    expect(loadError(pack.dir).message).toContain('logo.onDark "example-white.png" cannot be read (EACCES)');
  });
});

describe('start-up hook (src/instrumentation.ts)', () => {
  function startUp() {
    process.env.NEXT_RUNTIME = 'nodejs';
    const exit = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
    const fatal = vi.spyOn(logger, 'fatal').mockImplementation(() => undefined);
    return { exit, fatal };
  }

  it('does nothing about the co-brand when TEMA_COBRAND_DIR is unset', async () => {
    const { exit, fatal } = startUp();
    await register();
    expect(exit).not.toHaveBeenCalled();
    expect(fatal).not.toHaveBeenCalled();
  });

  it('loads a valid pack and keeps running', async () => {
    setPackDir(example().dir);
    const { exit, fatal } = startUp();
    await register();
    expect(exit).not.toHaveBeenCalled();
    expect(fatal).not.toHaveBeenCalled();
  });

  it('stops with exit code 1 and one fatal line when a logo cannot be read', async () => {
    const pack = example();
    deny('open', path.join(pack.dir, 'example-white.png'));
    setPackDir(pack.dir);
    const { exit, fatal } = startUp();
    await register();
    expect(exit).toHaveBeenCalledExactlyOnceWith(1);
    expect(fatal).toHaveBeenCalledTimes(1);
    const message = fatal.mock.calls[0]?.[1] as unknown as string;
    expect(message).toMatch(/^Invalid co-brand pack in TEMA_COBRAND_DIR=.*cannot be read \(EACCES\)/);
  });

  it('stops with exit code 1 on an invalid pack', async () => {
    const pack = writePack({ name: EXAMPLE_BRAND, logo: { onDark: '../x.png' } });
    packs.push(pack);
    setPackDir(pack.dir);
    const { exit, fatal } = startUp();
    await register();
    expect(exit).toHaveBeenCalledExactlyOnceWith(1);
    expect(fatal.mock.calls[0]?.[1]).toMatch(/logo\.onDark must be a plain file name/);
  });

  // Security check SEC-F07: an invalid environment stops the process at start, before the co-brand pack
  // (or anything else) is read, instead of leaving a server that answers 500 on every request.
  it('stops with exit code 1 and one fatal line when the environment is invalid', async () => {
    const secret = process.env.AUTH_SECRET;
    try {
      setPackDir(example().dir);
      process.env.AUTH_SECRET = 'too short';
      resetEnvForTests();
      const { exit, fatal } = startUp();
      await register();
      expect(exit).toHaveBeenCalledExactlyOnceWith(1);
      expect(fatal).toHaveBeenCalledTimes(1);
      expect(fatal.mock.calls[0]?.[1]).toMatch(/^Invalid environment: AUTH_SECRET/);
      expect(fatal.mock.calls[0]?.[1]).not.toContain('too short');
    } finally {
      process.env.AUTH_SECRET = secret;
      resetEnvForTests();
    }
  });
});
