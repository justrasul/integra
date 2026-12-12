import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

// Finds the message keys thrown as expected failures, `new DomainError('errors.…')` and
// `new ConflictError('errors.…')`, so the lint can check that each one exists in the catalogs.
// A code that is not a literal (a variable, a template) cannot be checked and is skipped.

export const ERROR_CLASSES: ReadonlySet<string> = new Set(['DomainError', 'ConflictError']);

export interface ThrownCode {
  /** Path relative to the scanned root. */
  file: string;
  line: number;
  column: number;
  code: string;
}

export function findErrorCodes(fileName: string, source: string): ThrownCode[] {
  const kind = fileName.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, kind);
  const found: ThrownCode[] = [];
  const visit = (node: ts.Node) => {
    if (
      ts.isNewExpression(node) &&
      ts.isIdentifier(node.expression) &&
      ERROR_CLASSES.has(node.expression.text) &&
      node.arguments?.[0] &&
      ts.isStringLiteralLike(node.arguments[0])
    ) {
      const arg = node.arguments[0];
      const { line, character } = sf.getLineAndCharacterOfPosition(arg.getStart(sf));
      found.push({ file: fileName, line: line + 1, column: character + 1, code: arg.text });
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

/** Scans .ts and .tsx files under the directories (relative to root), skipping tests. */
export function scanErrorCodes(root: string, directories: readonly string[]): ThrownCode[] {
  const found: ThrownCode[] = [];
  for (const dir of directories) {
    const abs = path.join(root, dir);
    if (!existsSync(abs)) continue;
    const files = readdirSync(abs, { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile() && /\.tsx?$/.test(e.name) && !/\.(test|spec)\.tsx?$/.test(e.name))
      .filter((e) => !e.name.endsWith('.d.ts'))
      .map((e) => path.join(e.parentPath, e.name))
      .sort();
    for (const file of files) {
      found.push(...findErrorCodes(path.relative(root, file), readFileSync(file, 'utf8')));
    }
  }
  return found;
}
