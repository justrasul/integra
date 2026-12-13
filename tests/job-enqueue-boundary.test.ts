import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

// One enqueue path (docs/plans/stage-1.md §E.1): every pipeline job goes through tema.job_outbox, and
// only the dispatcher calls pg-boss `send` for it. This test parses the imports of every source file:
// - pg-boss may be imported for its values (the PgBoss class, adapters) only by the worker's entry
//   (worker.ts: pg-boss itself, the audit scheduling and run-now) and the dispatcher; other worker files
//   may import its types;
// - nothing outside src/worker imports pg-boss or the worker, so the web application cannot reach the
//   queue except through the outbox;
// - `.send(` on pg-boss appears in the dispatcher and in worker.ts's run-now of the audit jobs only.

const ROOT = path.resolve(import.meta.dirname, '..');
const VALUE_IMPORTERS = ['src/worker/dispatcher.ts', 'src/worker/worker.ts'];

function sources(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(path.join(ROOT, dir))) {
    const rel = path.posix.join(dir, name);
    if (statSync(path.join(ROOT, rel)).isDirectory()) out.push(...sources(rel));
    else if (/\.(ts|tsx|mts|js|mjs)$/.test(name) && !/\.test\.ts$/.test(name)) out.push(rel);
  }
  return out;
}

interface Import {
  file: string;
  module: string;
  typeOnly: boolean;
}

function imports(file: string): Import[] {
  const text = readFileSync(path.join(ROOT, file), 'utf8');
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const found: Import[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const clause = node.importClause;
      const named =
        clause?.namedBindings && ts.isNamedImports(clause.namedBindings) ? clause.namedBindings : null;
      const typeOnly =
        !!clause &&
        (clause.isTypeOnly ||
          (!clause.name &&
            !!named &&
            named.elements.length > 0 &&
            named.elements.every((e) => e.isTypeOnly)));
      found.push({ file, module: node.moduleSpecifier.text, typeOnly });
    } else if (
      ts.isExportDeclaration(node) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      found.push({ file, module: node.moduleSpecifier.text, typeOnly: node.isTypeOnly });
    } else if (
      ts.isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === 'require')) &&
      node.arguments[0] &&
      ts.isStringLiteral(node.arguments[0])
    ) {
      found.push({ file, module: node.arguments[0].text, typeOnly: false });
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

const files = [...sources('src'), ...sources('scripts'), ...sources('e2e')];
const all = files.flatMap(imports);
const isPgBoss = (m: string) => m === 'pg-boss' || m.startsWith('pg-boss/');

describe('job enqueue boundary', () => {
  it('finds the source files and their imports', () => {
    expect(files).toContain('src/worker/dispatcher.ts');
    expect(all.some((i) => i.file === 'src/worker/dispatcher.ts' && i.module === 'pg-boss')).toBe(true);
  });

  it('lets only the worker entry and the dispatcher import pg-boss values', () => {
    const valueImporters = [
      ...new Set(all.filter((i) => isPgBoss(i.module) && !i.typeOnly).map((i) => i.file)),
    ];
    expect(valueImporters.sort()).toEqual(VALUE_IMPORTERS);
  });

  it('keeps pg-boss and the worker out of everything but src/worker', () => {
    const outside = all.filter(
      (i) =>
        !i.file.startsWith('src/worker/') &&
        (isPgBoss(i.module) || /(^|\/)worker(\/|$)/.test(i.module.replace(/^@\//, 'src/'))),
    );
    expect(outside.map((i) => `${i.file} -> ${i.module}`)).toEqual([]);
  });

  it('calls pg-boss send only in the dispatcher and in the audit jobs run-now', () => {
    const calls: string[] = [];
    for (const file of files.filter((f) => f.startsWith('src/'))) {
      const text = readFileSync(path.join(ROOT, file), 'utf8');
      // send and its variants, and bulk insert: each would be a path into the queue.
      for (const m of text.matchAll(/\b(\w+)\.(send(?:After|Throttled|Debounced)?|insert)\(/g)) {
        if (m[2] !== 'insert' || /boss/i.test(m[1] ?? '')) calls.push(`${file}: ${m[0]}`);
      }
    }
    expect(calls.sort()).toEqual([
      'src/worker/dispatcher.ts: boss.send(',
      'src/worker/worker.ts: boss.send(',
    ]);
    const worker = readFileSync(path.join(ROOT, 'src/worker/worker.ts'), 'utf8');
    // The one send in worker.ts queues an audit job by name from the audit registry.
    expect(worker).toMatch(/for \(const job of JOBS\)[\s\S]*?boss\.send\(job\.name, data\)/);
  });
});
