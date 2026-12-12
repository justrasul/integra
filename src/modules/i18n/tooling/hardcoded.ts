import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

// Finds user-facing text written straight into JSX (CLAUDE.md: no hard-coded user-facing strings).
// Uses the TypeScript parser, so text is found by syntax rather than by regular expressions:
//   - JSX text that contains a letter: <p>Save</p>
//   - string or template literals rendered as JSX children: {'Save'}, {ok ? 'Yes' : t('no')}
//   - the same in attributes people read or hear: placeholder, title, alt, aria-label, label, …
// A finding is allowed when its own line carries `i18n-ignore` followed by a reason, or when the line
// above is nothing but such a comment:
//   <span>TEMA</span> {/* i18n-ignore: product name, never translated */}
//   title="TEMA" // i18n-ignore: product name
//   {/* i18n-ignore: product name */}
//   <small>TEMA</small>

export const SCANNED_DIRECTORIES = ['src/app', 'src/components'] as const;

export const USER_FACING_ATTRIBUTES: ReadonlySet<string> = new Set([
  'placeholder',
  'title',
  'alt',
  'label',
  'aria-label',
  'aria-description',
  'aria-placeholder',
  'aria-roledescription',
  'aria-valuetext',
]);

export interface HardcodedFinding {
  rule: 'hardcoded-string' | 'i18n-ignore-reason';
  /** Path relative to the scanned root. */
  file: string;
  line: number;
  column: number;
  text: string;
  message: string;
}

const LETTER = /\p{L}/u;
const HTML_ENTITY = /&(?:[a-zA-Z][a-zA-Z0-9]*|#\d+|#x[0-9a-fA-F]+);/g;
// `i18n-ignore`, then optional ':' or a dash, then the reason (at least three visible characters).
const IGNORE_MARKER = /i18n-ignore\b(?<rest>[^\n]*)/;
const REASON = /^[\s:—–-]*(?<reason>[^\s*/][^*]*?)\s*(?:\*\/.*)?$/;
// A line holding only the marker comment, which then applies to the next line.
const MARKER_ONLY_LINE = /^\s*(?:\{\s*\/\*|\/\*|\/\/)\s*i18n-ignore\b[^\n]*$/;

function hasLetters(text: string): boolean {
  return LETTER.test(text.replace(HTML_ENTITY, ''));
}

type IgnoreState = 'none' | 'ignored' | 'no-reason';

function ignoreStateOfLine(line: string | undefined): IgnoreState {
  if (line === undefined) return 'none';
  const marker = IGNORE_MARKER.exec(line);
  if (!marker) return 'none';
  const reason = REASON.exec(marker.groups?.rest ?? '')?.groups?.reason?.trim() ?? '';
  return reason.replace(/[^\p{L}\p{N}]/gu, '').length >= 3 ? 'ignored' : 'no-reason';
}

/** Literal pieces of an expression that would be rendered as text. */
function renderedLiterals(expression: ts.Expression): ts.Node[] {
  const node = ts.skipPartiallyEmittedExpressions(expression);
  if (ts.isParenthesizedExpression(node)) return renderedLiterals(node.expression);
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return [node];
  if (ts.isTemplateExpression(node)) return [node];
  if (ts.isConditionalExpression(node))
    return [...renderedLiterals(node.whenTrue), ...renderedLiterals(node.whenFalse)];
  if (ts.isBinaryExpression(node)) {
    const op = node.operatorToken.kind;
    if (op === ts.SyntaxKind.AmpersandAmpersandToken) return renderedLiterals(node.right);
    if (op === ts.SyntaxKind.BarBarToken || op === ts.SyntaxKind.QuestionQuestionToken) {
      return [...renderedLiterals(node.left), ...renderedLiterals(node.right)];
    }
    if (op === ts.SyntaxKind.PlusToken)
      return [...renderedLiterals(node.left), ...renderedLiterals(node.right)];
  }
  return [];
}

function literalText(node: ts.Node): string {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  if (ts.isTemplateExpression(node)) {
    return [node.head.text, ...node.templateSpans.map((span) => span.literal.text)].join(' ');
  }
  if (ts.isJsxText(node)) return node.text;
  return '';
}

/** Scans one TSX source text. */
export function scanSource(fileName: string, source: string): HardcodedFinding[] {
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const lines = source.split('\n');
  const findings: HardcodedFinding[] = [];

  const report = (node: ts.Node, text: string, where: string) => {
    const start = ts.isJsxText(node)
      ? node.pos + (node.text.length - node.text.trimStart().length)
      : node.getStart(sf);
    const { line, character } = sf.getLineAndCharacterOfPosition(start);
    const lineAbove = lines[line - 1];
    const own = ignoreStateOfLine(lines[line]);
    const above =
      lineAbove !== undefined && MARKER_ONLY_LINE.test(lineAbove) ? ignoreStateOfLine(lineAbove) : 'none';
    const state = own !== 'none' ? own : above;
    const shown = text.trim().replace(/\s+/g, ' ').slice(0, 60);
    if (state === 'ignored') return;
    if (state === 'no-reason') {
      findings.push({
        rule: 'i18n-ignore-reason',
        file: fileName,
        line: line + 1,
        column: character + 1,
        text: shown,
        message: 'i18n-ignore needs a reason, e.g. {/* i18n-ignore: product name */}',
      });
      return;
    }
    findings.push({
      rule: 'hardcoded-string',
      file: fileName,
      line: line + 1,
      column: character + 1,
      text: shown,
      message: `Hard-coded ${where} "${shown}"; use a message from the catalogs (t('namespace.key'))`,
    });
  };

  const checkExpression = (expression: ts.Expression | undefined, where: string) => {
    if (!expression) return;
    for (const literal of renderedLiterals(expression)) {
      const text = literalText(literal);
      if (hasLetters(text)) report(literal, text, where);
    }
  };

  const visit = (node: ts.Node) => {
    if (ts.isJsxText(node)) {
      if (hasLetters(node.text)) report(node, node.text, 'JSX text');
    } else if (ts.isJsxExpression(node) && node.parent && !ts.isJsxAttribute(node.parent)) {
      checkExpression(node.expression, 'JSX text');
    } else if (ts.isJsxAttribute(node)) {
      const name = node.name.getText(sf);
      if (USER_FACING_ATTRIBUTES.has(name) && node.initializer) {
        if (ts.isStringLiteral(node.initializer)) {
          if (hasLetters(node.initializer.text))
            report(node.initializer, node.initializer.text, `${name} attribute`);
        } else if (ts.isJsxExpression(node.initializer)) {
          checkExpression(node.initializer.expression, `${name} attribute`);
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return findings;
}

function listTsxFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter(
      (entry) => entry.isFile() && entry.name.endsWith('.tsx') && !/\.(test|spec)\.tsx$/.test(entry.name),
    )
    .map((entry) => path.join(entry.parentPath, entry.name))
    .sort();
}

/** Scans every .tsx file under the given directories (relative to root). */
export function scanDirectories(
  root: string,
  directories: readonly string[] = SCANNED_DIRECTORIES,
): HardcodedFinding[] {
  const findings: HardcodedFinding[] = [];
  for (const dir of directories) {
    for (const file of listTsxFiles(path.join(root, dir))) {
      findings.push(...scanSource(path.relative(root, file), readFileSync(file, 'utf8')));
    }
  }
  return findings;
}
