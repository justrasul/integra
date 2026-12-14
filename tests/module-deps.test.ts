import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

// Module dependencies (docs/plans/stage-1.md §D.1; docs/ARCHITECTURE.md §4). Every import under src/ is
// parsed (static, re-export and dynamic) and checked against these rules:
//
// 1. A module under src/modules/<m> may import another module only along an edge of the D.1 table, or a
//    Stage 0 edge listed below with its reason (to be decided; ARCHITECTURE §4).
// 2. `access/policy.ts` and `access/types.ts` are leaf files any module may import (the role matrix and
//    the Actor type); they themselves import only src/platform.
// 3. Nothing under src/platform imports a module, a composition root or an app.
// 4. Apps (src/app, src/components) import a module only through its index.ts (a stylesheet asset of a
//    module is not code and is allowed).
//    The independent audit verifier (src/cli/audit-verifier) imports nothing else in src/, so modules
//    may call it ("verify now", the seed's final check).
// 5. Composition roots (src/worker, src/cli, src/instrumentation.ts, src/startup-facts.ts) may import any
//    module. `demo` is the seed's composition module: it imports other modules through their index.ts
//    only, and no module imports it.
// 6. A directory under src/modules that the table does not name fails the test.
//
// The whole D.1 table is entered now, including the modules later slices create, so no slice widens it
// quietly. `check()` is the same function the planted-import tests call.

const ROOT = path.resolve(import.meta.dirname, '..');
const SRC = path.join(ROOT, 'src');

/** docs/plans/stage-1.md §D.1, "May depend on". */
const D1: Readonly<Record<string, readonly string[]>> = {
  access: ['audit'],
  audit: [],
  config: ['audit', 'i18n'],
  i18n: [],
  llm: ['audit', 'config'],
  content: ['audit', 'config', 'i18n', 'llm'],
  stt: [],
  documents: [],
  pipeline: ['access', 'audit', 'config', 'content'],
  intake: ['access', 'audit', 'config', 'content', 'llm', 'pipeline'],
  routing: ['audit', 'config', 'pipeline'],
  scoring: ['audit', 'config', 'content', 'intake', 'llm'],
  // Widened on 2026-12-14 (slice 1.5; plan §D.1 note): the read models write their read event (audit)
  // and read topic rows through the pipeline's exported functions instead of its tables.
  analytics: ['access', 'audit', 'config', 'pipeline'],
  // "Unchanged; not built in Stage 1": the ARCHITECTURE §4 entries as they stood.
  channels: ['i18n', 'audit'],
  agent: ['pipeline', 'channels', 'llm'],
  money: ['pipeline', 'audit'],
};

/**
 * Edges that exist since Stage 0 and that the D.1 table does not list. Kept, with the reason, until the
 * architecture decision in docs/ARCHITECTURE.md §4; a new edge outside D.1 needs an entry here first.
 */
const STAGE_0_EDGES: readonly { from: string; to: string; reason: string }[] = [
  {
    from: 'access',
    to: 'config',
    reason: 'access codes read their lifetime and limits from the effective settings',
  },
  { from: 'access', to: 'i18n', reason: 'locale checks, the user-preference source and the consent texts' },
];

/** Leaf files of `access` any module may import; they import only src/platform. */
const LEAF_FILES = ['modules/access/policy', 'modules/access/types'] as const;

/** The independent audit verifier: it imports nothing in src/, so a module may use it ("verify now"). */
const VERIFIER = 'cli/audit-verifier';
const isVerifier = (rel: string) => rel === VERIFIER || rel.startsWith(`${VERIFIER}/`);

const COMPOSITION_MODULES = ['demo'];
const COMPOSITION_ROOTS = ['worker/', 'cli/', 'instrumentation', 'startup-facts'];
const APPS = ['app/', 'components/'];

interface SourceFile {
  /** Path relative to src/, with forward slashes. */
  file: string;
  text: string;
}

interface Violation {
  file: string;
  specifier: string;
  rule: string;
}

/** Import specifiers of a source text: static imports, re-exports and dynamic imports. */
function specifiers(text: string): string[] {
  return ts.preProcessFile(text, true, true).importedFiles.map((f) => f.fileName);
}

/** The target of a specifier as a path relative to src/ (no extension), or null for a package. */
function resolve(file: string, spec: string): string | null {
  let abs: string;
  if (spec.startsWith('@/')) abs = path.join(SRC, spec.slice(2));
  else if (spec.startsWith('.')) abs = path.resolve(path.join(SRC, path.dirname(file)), spec);
  else return null;
  const rel = path.relative(SRC, abs).split(path.sep).join('/');
  if (rel.startsWith('..')) return `../${rel}`;
  return rel.replace(/\.(ts|tsx|mts|js|mjs)$/, '').replace(/\/index$/, '');
}

const moduleOf = (rel: string): string | null => /^modules\/([^/]+)/.exec(rel)?.[1] ?? null;
const isAsset = (rel: string) => /\.(css|svg|png|woff2?|json)$/.test(rel);
const isLeaf = (rel: string) => (LEAF_FILES as readonly string[]).includes(rel);

function allowedEdge(from: string, to: string): boolean {
  if (D1[from]?.includes(to)) return true;
  return STAGE_0_EDGES.some((e) => e.from === from && e.to === to);
}

/** Every violation of the rules above in `files`. */
function check(files: readonly SourceFile[]): Violation[] {
  const out: Violation[] = [];
  const known = new Set([...Object.keys(D1), ...COMPOSITION_MODULES]);
  for (const { file, text } of files) {
    const own = moduleOf(file);
    if (own && !known.has(own)) {
      out.push({ file, specifier: '', rule: `module ${own} is not in the D.1 table` });
    }
    const ownPath = file.replace(/\.(ts|tsx|mts|js|mjs)$/, '').replace(/\/index$/, '');
    for (const spec of specifiers(text)) {
      const target = resolve(file, spec);
      if (target === null) continue;
      const fail = (rule: string) => out.push({ file, specifier: spec, rule });
      // Data outside src/ (message catalogs, locale descriptors) is not code.
      if (target.startsWith('../')) {
        if (!isAsset(target)) fail('code outside src/ is not imported');
        continue;
      }
      const to = moduleOf(target);

      if (isVerifier(ownPath)) {
        if (!isVerifier(target)) fail('the independent verifier imports nothing else in src/');
        continue;
      }
      if (file.startsWith('platform/')) {
        if (!target.startsWith('platform/')) fail('src/platform imports nothing outside src/platform');
        continue;
      }
      if (isLeaf(ownPath)) {
        if (!target.startsWith('platform/') && !isLeaf(target))
          fail('an access leaf file imports only src/platform');
        continue;
      }
      if (own && COMPOSITION_MODULES.includes(own)) {
        if (to && to !== own && target !== `modules/${to}`)
          fail(`${own} imports ${to} only through its index.ts`);
        if (!to && !target.startsWith('platform/') && !isVerifier(target)) {
          fail(`${own} imports only modules, src/platform and the verifier`);
        }
        continue;
      }
      if (own) {
        if (!to) {
          if (!target.startsWith('platform/') && !isVerifier(target)) {
            fail(`module ${own} imports only modules, src/platform and the verifier`);
          }
          continue;
        }
        if (to === own) continue;
        if (COMPOSITION_MODULES.includes(to)) {
          fail(`no module imports the composition module ${to}`);
          continue;
        }
        if (isLeaf(target)) continue;
        if (!allowedEdge(own, to)) fail(`${own} -> ${to} is not in the D.1 table`);
        continue;
      }
      if (APPS.some((a) => file.startsWith(a))) {
        if (to && target !== `modules/${to}` && !isAsset(target)) {
          fail(`apps import ${to} only through its index.ts`);
        }
        if (target.startsWith('worker/') || target.startsWith('cli/'))
          fail('apps do not import the worker or the CLI');
        continue;
      }
      if (COMPOSITION_ROOTS.some((r) => file.startsWith(r))) continue;
      fail('file outside the known areas of src/ (platform, modules, apps, composition roots)');
    }
  }
  return out;
}

function sources(dir: string): SourceFile[] {
  const out: SourceFile[] = [];
  for (const name of readdirSync(dir)) {
    const abs = path.join(dir, name);
    if (statSync(abs).isDirectory()) out.push(...sources(abs));
    else if (/\.(ts|tsx|mts|js|mjs)$/.test(name) && !/\.test\.tsx?$/.test(name)) {
      out.push({ file: path.relative(SRC, abs).split(path.sep).join('/'), text: readFileSync(abs, 'utf8') });
    }
  }
  return out;
}

describe('module dependencies (D.1)', () => {
  const files = sources(SRC);

  it('finds the source tree', () => {
    expect(files.length).toBeGreaterThan(50);
    expect(files.some((f) => f.file === 'modules/access/policy.ts')).toBe(true);
  });

  it('has no import outside the table, the Stage 0 edges and the area rules', () => {
    expect(check(files)).toEqual([]);
  });

  it('lists every module directory in the table', () => {
    const dirs = readdirSync(path.join(SRC, 'modules')).filter((d) =>
      statSync(path.join(SRC, 'modules', d)).isDirectory(),
    );
    for (const d of dirs) expect([...Object.keys(D1), ...COMPOSITION_MODULES], d).toContain(d);
  });

  it('keeps every Stage 0 edge in use (a stale exception is removed, not kept)', () => {
    for (const e of STAGE_0_EDGES) {
      const used = files.some(
        (f) =>
          moduleOf(f.file) === e.from &&
          specifiers(f.text).some((s) => {
            const t = resolve(f.file, s);
            return t !== null && moduleOf(t) === e.to && !isLeaf(t);
          }),
      );
      expect(used, `${e.from} -> ${e.to}`).toBe(true);
    }
  });

  it('keeps the D.1 table acyclic', () => {
    const seen = new Map<string, 'open' | 'done'>();
    const visit = (m: string, trail: string[]): void => {
      if (seen.get(m) === 'done') return;
      if (seen.get(m) === 'open') throw new Error(`cycle: ${[...trail, m].join(' -> ')}`);
      seen.set(m, 'open');
      for (const n of [...(D1[m] ?? []), ...STAGE_0_EDGES.filter((e) => e.from === m).map((e) => e.to)]) {
        visit(n, [...trail, m]);
      }
      seen.set(m, 'done');
    };
    for (const m of Object.keys(D1)) visit(m, []);
  });
});

describe('module dependencies: planted imports fail the check', () => {
  const planted = (file: string, text: string) => check([{ file, text }]);

  it('refuses an edge the table does not list', () => {
    expect(planted('modules/audit/planted.ts', "import { x } from '@/modules/config';")).toEqual([
      {
        file: 'modules/audit/planted.ts',
        specifier: '@/modules/config',
        rule: 'audit -> config is not in the D.1 table',
      },
    ]);
    // Relative paths and dynamic imports count too.
    expect(planted('modules/i18n/planted.ts', "const m = await import('../llm');")).toHaveLength(1);
    expect(planted('modules/config/planted.ts', "export * from '../access/auth';")).toHaveLength(1);
  });

  it('allows the edges of the table and the access leaf files', () => {
    expect(planted('modules/config/ok.ts', "import { appendAudit } from '@/modules/audit';")).toEqual([]);
    expect(planted('modules/audit/ok.ts', "import type { Actor } from '@/modules/access/types';")).toEqual(
      [],
    );
    expect(planted('modules/scoring/ok.ts', "import { x } from '@/modules/intake';")).toEqual([]);
  });

  it('refuses a platform file that imports a module or a composition root', () => {
    expect(planted('platform/planted.ts', "import { x } from '@/modules/audit';")).toHaveLength(1);
    expect(planted('platform/planted.ts', "import { x } from '@/startup-facts';")).toHaveLength(1);
    expect(planted('platform/ok.ts', "import { x } from './db'; import { z } from 'zod';")).toEqual([]);
  });

  it('refuses an access leaf file that imports more than src/platform', () => {
    expect(
      planted('modules/access/policy.ts', "import { appendAudit } from '@/modules/audit';"),
    ).toHaveLength(1);
  });

  it('refuses an app that reaches past a module index, and allows its stylesheet', () => {
    expect(planted('app/page.tsx', "import { x } from '@/modules/config/settings';")).toHaveLength(1);
    expect(planted('components/Thing.tsx', "import { x } from '@/modules/config';")).toEqual([]);
    expect(planted('app/layout.tsx', "import '@/modules/i18n/fonts.css';")).toEqual([]);
  });

  it('refuses a module that imports the seed module, and the seed past an index', () => {
    expect(planted('modules/config/planted.ts', "import { x } from '@/modules/demo';")).toHaveLength(1);
    expect(planted('modules/demo/planted.ts', "import { x } from '@/modules/config/settings';")).toHaveLength(
      1,
    );
  });

  it('refuses a verifier that imports the code it verifies', () => {
    expect(planted('cli/audit-verifier/planted.ts', "import { x } from '@/modules/audit';")).toHaveLength(1);
    expect(planted('modules/audit/ok.ts', "import { verifyAll } from '@/cli/audit-verifier';")).toEqual([]);
  });

  it('refuses a module directory the table does not name', () => {
    expect(planted('modules/reports/index.ts', '')).toEqual([
      { file: 'modules/reports/index.ts', specifier: '', rule: 'module reports is not in the D.1 table' },
    ]);
  });
});
