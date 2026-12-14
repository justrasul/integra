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
// - a pg-boss enqueue (send and its variants, insert, publish) appears in the dispatcher and in
//   worker.ts's run-now of the audit jobs only. The TypeScript checker decides what a call is, not the
//   receiver's name: `jobs.send(` on OutboxJobQueue is the outbox path and allowed, while a PgBoss
//   reached through an alias, a parameter or a destructured method is still reported (review of
//   slice 1.1; fixtures in tests/fixtures/job-boundary/). The database is the hard boundary: only
//   tema_queue may use schema pgboss (migration 20261213160000).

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
const FIXTURE_OUTBOX = 'tests/fixtures/job-boundary/outbox-send.ts';
const FIXTURE_DIRECT = 'tests/fixtures/job-boundary/direct-send.ts';

/** pg-boss methods that put a job into a queue. */
const ENQUEUE_METHODS = new Set(['send', 'sendAfter', 'sendThrottled', 'sendDebounced', 'insert', 'publish']);
const PG_BOSS_DIR = `${path.sep}node_modules${path.sep}pg-boss${path.sep}`;

let program: ts.Program | null = null;

/** One program over src and the fixtures, with the repository's compiler options (built once). */
function checked(): ts.Program {
  if (program) return program;
  const config = ts.getParsedCommandLineOfConfigFile(path.join(ROOT, 'tsconfig.json'), undefined, {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic: (d) => {
      throw new Error(ts.flattenDiagnosticMessageText(d.messageText, '\n'));
    },
  });
  if (!config) throw new Error('tsconfig.json could not be read');
  const roots = [...files.filter((f) => f.startsWith('src/')), FIXTURE_OUTBOX, FIXTURE_DIRECT];
  program = ts.createProgram({
    rootNames: roots.map((f) => path.join(ROOT, f)),
    options: { ...config.options, incremental: false, noEmit: true },
  });
  return program;
}

/** True when the declaration is a method of pg-boss's own type definitions. */
function isPgBossMethod(declaration: ts.Node | undefined): boolean {
  const file = declaration?.getSourceFile().fileName;
  return !!file && path.normalize(file).includes(PG_BOSS_DIR);
}

/**
 * pg-boss enqueue calls in a file, as `<file>: <callee>(`. A call counts when the method it resolves to
 * is declared by pg-boss: through the call's signature, or, for `method.call(...)` and
 * `method.apply(...)`, through the symbol of the method the call is made on.
 */
function enqueueCalls(p: ts.Program, file: string): string[] {
  const sf = p.getSourceFile(path.join(ROOT, file));
  if (!sf) throw new Error(`${file} is not in the program`);
  const checker = p.getTypeChecker();
  const found: string[] = [];
  const nameOf = (e: ts.Expression): string | null =>
    ts.isPropertyAccessExpression(e) ? e.name.text : ts.isIdentifier(e) ? e.text : null;
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      let method: ts.Expression | null = callee;
      // `send.call(boss, ...)` or `send.apply(boss, [...])`: judge the method itself.
      if (ts.isPropertyAccessExpression(callee) && ['call', 'apply', 'bind'].includes(callee.name.text)) {
        method = callee.expression;
      }
      const name = method ? nameOf(method) : null;
      if (method && name && ENQUEUE_METHODS.has(name)) {
        const symbol = checker.getSymbolAtLocation(
          ts.isPropertyAccessExpression(method) ? method.name : method,
        );
        const target =
          symbol && symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
        const declarations = [
          checker.getResolvedSignature(node)?.declaration,
          ...(target?.declarations ?? []),
          // A destructured method: the declaration of the property it was taken from.
          ...(target?.declarations ?? []).flatMap((d) =>
            ts.isBindingElement(d) ? (checker.getTypeAtLocation(d).getSymbol()?.declarations ?? []) : [],
          ),
        ];
        if (declarations.some((d) => isPgBossMethod(d))) found.push(`${file}: ${callee.getText(sf)}(`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}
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

  it('calls a pg-boss enqueue only in the dispatcher and in the audit jobs run-now', () => {
    const calls = files.filter((f) => f.startsWith('src/')).flatMap((f) => enqueueCalls(checked(), f));
    expect(calls.sort()).toEqual([
      'src/worker/dispatcher.ts: opts.boss.send(',
      'src/worker/worker.ts: boss.send(',
    ]);
    const worker = readFileSync(path.join(ROOT, 'src/worker/worker.ts'), 'utf8');
    // The one send in worker.ts queues an audit job by name from the audit registry.
    expect(worker).toMatch(/for \(const job of JOBS\)[\s\S]*?boss\.send\(job\.name, data\)/);
  });

  it('allows jobs.send( through OutboxJobQueue (positive fixture)', () => {
    const text = readFileSync(path.join(ROOT, FIXTURE_OUTBOX), 'utf8');
    expect(text).toMatch(/\bjobs\.send\(/);
    expect(enqueueCalls(checked(), FIXTURE_OUTBOX)).toEqual([]);
  });

  it('reports pg-boss enqueues whatever the receiver is called (negative fixture)', () => {
    expect(enqueueCalls(checked(), FIXTURE_DIRECT)).toEqual([
      `${FIXTURE_DIRECT}: q.send(`,
      `${FIXTURE_DIRECT}: queue.insert(`,
      `${FIXTURE_DIRECT}: sendAfter.call(`,
      `${FIXTURE_DIRECT}: queue.publish(`,
    ]);
  });
});
