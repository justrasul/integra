import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// Supply-chain rules from docs/DEPENDENCIES.md that live in configuration files, checked by reading
// them: the licence allow-list, and the integrity pin of pnpm itself in CI and the Dockerfile.

const root = path.resolve(import.meta.dirname, '..');
const read = (file: string) => readFileSync(path.join(root, file), 'utf8');

describe('licence allow-list', () => {
  it('accepts only the documented permissive licences without a per-package exception', () => {
    const policy = JSON.parse(read('licences.allow.json')) as { accepted: string[] };
    expect([...policy.accepted].sort()).toEqual(
      ['0BSD', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', 'ISC', 'MIT', 'PostgreSQL'].sort(),
    );
  });
});

describe('pnpm installation', () => {
  const version = (JSON.parse(read('package.json')) as { packageManager: string }).packageManager.replace(
    /^pnpm@/,
    '',
  );

  /** The lockfile's integrity for a package (pnpm itself by default), as hex (what sha512sum prints). */
  function lockfileSha512(name = 'pnpm'): string {
    const lock = read('pnpm-lock.yaml');
    const key = `${name}@${version}`.replace(/[.@/]/g, (c) => `\\${c}`);
    const match = lock.match(
      new RegExp(`\\n  '?${key}'?:\\n    resolution: \\{integrity: sha512-([^}]+)\\}`),
    );
    expect(match, `${name}@${version} in pnpm-lock.yaml`).not.toBeNull();
    return Buffer.from(match?.[1] ?? '', 'base64').toString('hex');
  }

  it('is checked against the lockfile integrity in CI, native binary included (SC-F01)', () => {
    const ci = read('.github/workflows/ci.yml');
    expect(ci).toMatch(new RegExp(`\\n  PNPM_VERSION: ${version.replace(/\./g, '\\.')}\\n`));
    expect(ci.match(/\n {2}PNPM_SHA512: ([0-9a-f]+)\n/)?.[1]).toBe(lockfileSha512());
    expect(ci.match(/\n {2}PNPM_EXE_LINUX_X64_SHA512: ([0-9a-f]+)\n/)?.[1]).toBe(
      lockfileSha512('@pnpm/exe.linux-x64'),
    );
    const installs = ci.match(/npm install -g[^\n]*/g) ?? [];
    expect(installs.length).toBeGreaterThan(0);
    for (const line of installs) {
      expect(line).not.toMatch(/pnpm@/);
      expect(line).toBe(
        'npm install -g --ignore-scripts --offline "$RUNNER_TEMP/pnpm.tgz" "$RUNNER_TEMP/pnpm-exe.tgz"',
      );
    }
    expect(
      ci.match(/"\$\{PNPM_SHA512\}"[^\n]*"\$\{PNPM_EXE_LINUX_X64_SHA512\}"[^\n]*\| sha512sum -c -/g)?.length,
    ).toBe(installs.length);
  });

  it('is checked against the lockfile integrity in the Dockerfile, native binary included (SC-F01)', () => {
    const docker = read('Dockerfile').replace(/\\\n/g, ' ');
    expect(docker).toMatch(new RegExp(`\\nARG PNPM_VERSION=${version.replace(/\./g, '\\.')}\\n`));
    expect(docker.match(/\nARG PNPM_SHA512=([0-9a-f]+)\n/)?.[1]).toBe(lockfileSha512());
    expect(docker.match(/\nARG PNPM_EXE_LINUX_X64_SHA512=([0-9a-f]+)\n/)?.[1]).toBe(
      lockfileSha512('@pnpm/exe.linux-x64'),
    );
    expect(docker.match(/\nARG PNPM_EXE_LINUX_ARM64_SHA512=([0-9a-f]+)\n/)?.[1]).toBe(
      lockfileSha512('@pnpm/exe.linux-arm64'),
    );
    const installs = docker.match(/npm install -g[^\n]*/g) ?? [];
    expect(installs.length).toBe(1);
    expect(installs[0]).not.toMatch(/pnpm@/);
    expect(docker).toMatch(
      /\| sha512sum -c - +&& npm install -g --ignore-scripts --offline "\/tmp\/pnpm-\$\{PNPM_VERSION\}\.tgz" "\/tmp\/pnpm-exe\.\$\{exe\}-\$\{PNPM_VERSION\}\.tgz" +&& \(cd "\$\(npm root -g\)\/pnpm" && node install\.js\)/,
    );
  });

  it('pulls no unpinned Dockerfile frontend (SC-F02)', () => {
    expect(read('Dockerfile')).not.toMatch(/^#\s*syntax\s*=/im);
  });
});

describe('tool telemetry', () => {
  it('keeps Next.js telemetry off in every script that runs next, and in .env.example', () => {
    const { scripts } = JSON.parse(read('package.json')) as { scripts: Record<string, string> };
    const nextScripts = Object.entries(scripts).filter(([, command]) => /(^|[\s;&|])next\s/.test(command));
    expect(nextScripts.map(([name]) => name).sort()).toEqual(['build', 'dev', 'start']);
    for (const [name, command] of nextScripts) {
      expect(command, name).toMatch(/^NEXT_TELEMETRY_DISABLED=1 next /);
    }
    expect(read('.env.example')).toMatch(/^NEXT_TELEMETRY_DISABLED=1$/m);
  });
});
