import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

// No display text in the database or the server modules (docs/plans/stage-1.md slice 1.3; CLAUDE.md
// "No hard-coded user-facing strings"): functions, views and server modules return codes, IDs and
// ordinals, and the interface renders them from the catalogs. This scanner finds string literals that
// read like a phrase of a human language, where such a phrase would be display text:
//   - SQL: the string literals of every function and procedure body (dollar-quoted, single-quoted or
//     BEGIN ATOMIC) and every view in db/migrations, except the messages of RAISE and ASSERT
//     (diagnostics: the application maps the SQLSTATE to a catalog code, docs/DATA_MODEL.md "Errors");
//     and the literals of INSERT and UPDATE statements and of DEFAULT clauses (slice 1.3 review), except
//     a JSON object keyed by locale tags: the names of a dictionary row in each language
//     ({"en": "New", "ru": "Новая"}), which are data the interface renders as such;
//   - TypeScript: the string and template literals of src/modules and src/worker (tests skipped), and
//     the SQL inside their sql`…` templates (scanned like a function body).
// A phrase is two words of letters separated by white space, the second at least two letters long
// ("Waiting for review", "Ожидает решения", "К рассмотрению"). A single word is flagged when it holds a
// letter outside ASCII ("Одобрено", "Қабылданды": no code is written so), or when it starts with a
// capital and is not an identifier ("Approved!", "Not-assessed"); other single words are codes far more
// often than text ('draft', 'author', 'Pending' as a type name), and HTTP header names are allowed
// (slice 1.3 review: single words and one-letter first words were missed). Regular expressions and JSON
// files are not string literals and are not scanned (the language-detection vocabulary is data,
// src/modules/content/detect-vocabulary.json).
//
// Not display text by construction, so never flagged:
//   - log messages (the first string argument of log.<level>, logger.<level>, ctx.log.<level>);
//   - error messages: arguments of `new …Error(…)`, `…Error(…)`, and `super(…)` in a class that
//     extends an …Error class (internal diagnostics; the interface shows DomainError codes only);
//   - terminal output of command-line entry points: console.*, process.stdout.write, process.stderr.write;
//   - module specifiers, literal types, property names;
//   - SQL handed to Kysely: identifiers with an alias ('tema.topics as t'), order lists
//     ('sort_order, code nulls first'), comparison operators ('is not'), and sql`…` / sql.raw(…) text
//     outside its own string literals.
// Anything else is either fixed (return a code) or listed below by file and line with a reason; an
// exception whose line no longer holds a finding is reported as stale, so the list cannot rot. Whole
// paths that hold no runtime server code are excluded with a reason.

export const DISPLAY_TEXT_DIRECTORIES = ['src/modules', 'src/worker'] as const;
export const MIGRATIONS_DIRECTORY = 'db/migrations';

export interface DisplayTextFinding {
  /** Path relative to the scanned root, with forward slashes. */
  file: string;
  line: number;
  column: number;
  text: string;
}

export interface DisplayTextException {
  file: string;
  line: number;
  reason: string;
}

/** Paths (a directory ending in `/`, or a file) that hold no runtime server code. */
export const EXCLUDED_PATHS: readonly { path: string; reason: string }[] = [
  {
    path: 'src/modules/i18n/tooling/',
    reason:
      'build-time lint and generators: messages for developers in the terminal and headers of generated files',
  },
  {
    path: 'src/modules/demo/',
    reason:
      'the fictional demo seed: dictionary names in three languages are seed data (in production the protocol office enters them), and its terminal report',
  },
  {
    path: 'src/worker/spike-skeleton.ts',
    reason:
      'the walking-skeleton spike, which runs only in development and test: its report is terminal output',
  },
];

export const DISPLAY_TEXT_EXCEPTIONS: readonly DisplayTextException[] = [
  {
    file: 'src/modules/access/auth.ts',
    line: 186,
    reason:
      'plain HTTP 404 body of the sign-in route for an unknown endpoint; the interface never renders it',
  },
  {
    file: 'src/modules/access/consent-text.ts',
    line: 69,
    reason: 'schema message of the consent-text file, read by the startup check for operators',
  },
  {
    file: 'src/modules/access/consent-text.ts',
    line: 79,
    reason: 'schema message of the consent-text file, read by the startup check for operators',
  },
  {
    file: 'src/modules/access/settings.ts',
    line: 7,
    reason:
      'the approval status of versioned configuration (CLAUDE.md rule 3), a marker in the document, not interface text',
  },
  {
    file: 'src/modules/i18n/defaults.ts',
    line: 5,
    reason:
      'the approval status of versioned configuration (CLAUDE.md rule 3), a marker in the document, not interface text',
  },
  {
    file: 'src/worker/schedules.ts',
    line: 19,
    reason:
      'the approval status of versioned configuration (CLAUDE.md rule 3), a marker in the document, not interface text',
  },
  {
    file: 'src/modules/i18n/descriptor.ts',
    line: 17,
    reason: 'schema message for locale.json, read by the i18n lint in the terminal',
  },
  { file: 'src/modules/i18n/fonts.ts', line: 37, reason: 'a font family name (CSS)' },
  { file: 'src/modules/i18n/fonts.ts', line: 44, reason: 'a font family name (CSS)' },
  { file: 'src/modules/i18n/fonts.ts', line: 55, reason: 'a CSS font stack' },
  { file: 'src/modules/i18n/fonts.ts', line: 56, reason: 'a CSS font stack' },
  { file: 'src/modules/i18n/fonts.ts', line: 57, reason: 'a CSS font stack' },
  {
    file: 'src/modules/pipeline/card-fields.ts',
    line: 86,
    reason: 'schema refinement message; every validation failure reaches the interface as errors.validation',
  },
  {
    file: 'src/modules/stt/fixed.ts',
    line: 11,
    reason:
      'the fictional transcript of the fixed speech-to-text adapter: content standing in for an engine, not interface text',
  },
  {
    file: 'src/worker/main.ts',
    line: 19,
    reason: 'command-line usage of the worker, printed in the terminal',
  },
  {
    file: 'db/migrations/20261212110000_audit_lanes.sql',
    line: 213,
    reason: 'a value of the PostgreSQL setting transaction_isolation, compared in a guard',
  },
  {
    file: 'db/migrations/20261212110000_audit_lanes.sql',
    line: 250,
    reason: 'a value of the PostgreSQL setting transaction_isolation, compared in a guard',
  },
];

// ------------------------------------------------------------------------------------------ phrases

const PHRASE = /\p{L}+\s+\p{L}{2,}/u;
/** One word with a letter outside ASCII: Cyrillic, Kazakh, accented Latin. */
const NON_ASCII_LETTER = /(?![A-Za-z])\p{L}/u;
const LETTER = /\p{L}/u;
const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;
/** HTTP header names, which start with capitals and hold hyphens: Content-Type, X-Request-Id. */
const HEADER_NAME = /^(?:[A-Z][a-z0-9]*|[A-Z]+)(?:-(?:[A-Z][a-z0-9]*|[A-Z]+))+$/;
/** IANA time zone names: Asia/Almaty, America/Argentina/Buenos_Aires. */
const TIME_ZONE = /^[A-Z][A-Za-z_]+(?:\/[A-Za-z_+-]+)+$/;
const IDENT = String.raw`[A-Za-z_][\w.]*`;
const ORDER_ITEM = String.raw`${IDENT}(?:\s+(?:asc|desc))?(?:\s+nulls\s+(?:first|last))?`;
/** Kysely table or column with an alias: 'tema.topics as t', 's.code as stage'. */
const SQL_ALIAS = new RegExp(String.raw`^\s*${IDENT}\s+as\s+${IDENT}\s*$`, 'i');
/** An order list: 'sort_order, code, company_id nulls first'. */
const SQL_ORDER = new RegExp(String.raw`^\s*${ORDER_ITEM}(?:\s*,\s*${ORDER_ITEM})*\s*$`, 'i');
const SQL_OPERATORS: ReadonlySet<string> = new Set([
  'is not',
  'not in',
  'not like',
  'not ilike',
  'is distinct from',
  'is not distinct from',
]);
/** A whole SQL statement written as a plain string. */
const SQL_STATEMENT =
  /^\s*(?:select\s|insert\s+into\s|update\s+\S+\s+set\s|delete\s+from\s|with\s+\w+\s+as\s|create\s|alter\s|drop\s|grant\s|revoke\s|lock\s+table\s|listen\s|notify\s|truncate\s)/i;

/** One word that reads like text rather than a code (see the file comment). */
function looksLikeDisplayWord(word: string): boolean {
  if (!LETTER.test(word)) return false;
  if (NON_ASCII_LETTER.test(word)) return true;
  if (!/^\p{Lu}/u.test(word) || IDENTIFIER.test(word) || HEADER_NAME.test(word)) return false;
  // Capitals only (a constant, a date format such as YYYY-MM-DD, a prefix such as T-) is a code.
  if (!/\p{Ll}/u.test(word)) return false;
  return !TIME_ZONE.test(word);
}

/** True when the text reads like a phrase of a human language rather than a code or SQL. */
export function looksLikeDisplayText(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed !== '' && !/\s/u.test(trimmed)) return looksLikeDisplayWord(trimmed);
  if (!PHRASE.test(text)) return false;
  if (SQL_OPERATORS.has(text.trim().toLowerCase())) return false;
  if (SQL_ALIAS.test(text) || SQL_ORDER.test(text) || SQL_STATEMENT.test(text)) return false;
  return true;
}

// ---------------------------------------------------------------------------------------------- SQL

interface SqlLiteral {
  text: string;
  /** Offset of the opening quote in the scanned text. */
  offset: number;
}

/**
 * The string literals of SQL code outside RAISE and ASSERT statements, skipping comments and quoted
 * identifiers. Dollar-quoted strings inside the code are scanned as code (an EXECUTE body, a nested
 * function).
 */
export function sqlStringLiterals(code: string): SqlLiteral[] {
  const found: SqlLiteral[] = [];
  let i = 0;
  let inDiagnostic = false;
  const n = code.length;
  while (i < n) {
    const c = code[i] as string;
    if (c === '-' && code[i + 1] === '-') {
      const end = code.indexOf('\n', i);
      i = end === -1 ? n : end + 1;
      continue;
    }
    if (c === '/' && code[i + 1] === '*') {
      const end = code.indexOf('*/', i + 2);
      i = end === -1 ? n : end + 2;
      continue;
    }
    if (c === '"') {
      const end = code.indexOf('"', i + 1);
      i = end === -1 ? n : end + 1;
      continue;
    }
    if (c === '$') {
      const tag = /^\$[A-Za-z_]*\$/.exec(code.slice(i));
      if (tag) {
        i += tag[0].length;
        continue;
      }
    }
    if (c === "'") {
      const escapes = i > 0 && /[eE]/.test(code[i - 1] as string) && !/\w/.test(code[i - 2] ?? '');
      let j = i + 1;
      let text = '';
      while (j < n) {
        const d = code[j] as string;
        if (escapes && d === '\\') {
          text += code[j + 1] ?? '';
          j += 2;
          continue;
        }
        if (d === "'") {
          if (code[j + 1] === "'") {
            text += "'";
            j += 2;
            continue;
          }
          break;
        }
        text += d;
        j += 1;
      }
      if (!inDiagnostic) found.push({ text, offset: i });
      i = j + 1;
      continue;
    }
    if (c === ';') {
      inDiagnostic = false;
      i += 1;
      continue;
    }
    if (/[A-Za-z_]/.test(c) && !/[\w$]/.test(code[i - 1] ?? '')) {
      const word = /^[A-Za-z_]\w*/.exec(code.slice(i))?.[0] ?? c;
      const lower = word.toLowerCase();
      if (lower === 'raise' || lower === 'assert') inDiagnostic = true;
      i += word.length;
      continue;
    }
    i += 1;
  }
  return found;
}

function lineAndColumn(text: string, offset: number): { line: number; column: number } {
  const before = text.slice(0, offset);
  const line = before.split('\n').length;
  return { line, column: offset - before.lastIndexOf('\n') };
}

/** Top-level statements of a migration: text and offset, split at `;` outside quotes and comments. */
function sqlStatements(sql: string): { text: string; offset: number }[] {
  const statements: { text: string; offset: number }[] = [];
  let start = 0;
  let i = 0;
  const n = sql.length;
  while (i < n) {
    const c = sql[i] as string;
    if (c === '-' && sql[i + 1] === '-') {
      const end = sql.indexOf('\n', i);
      i = end === -1 ? n : end + 1;
    } else if (c === '/' && sql[i + 1] === '*') {
      const end = sql.indexOf('*/', i + 2);
      i = end === -1 ? n : end + 2;
    } else if (c === "'" || c === '"') {
      let j = i + 1;
      while (j < n && !(sql[j] === c && sql[j + 1] !== c)) j += sql[j] === c ? 2 : 1;
      i = j + 1;
    } else if (c === '$' && /^\$[A-Za-z_]*\$/.test(sql.slice(i))) {
      const tag = /^\$[A-Za-z_]*\$/.exec(sql.slice(i))?.[0] as string;
      const end = sql.indexOf(tag, i + tag.length);
      i = end === -1 ? n : end + tag.length;
    } else if (c === ';') {
      statements.push({ text: sql.slice(start, i), offset: start });
      start = i + 1;
      i += 1;
    } else {
      i += 1;
    }
  }
  if (sql.slice(start).trim() !== '') statements.push({ text: sql.slice(start), offset: start });
  return statements;
}

/** Code with its comments blanked out (same length), so keyword tests ignore commented text. */
function withoutComments(code: string): string {
  return code
    .replace(/--[^\n]*/g, (m) => ' '.repeat(m.length))
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
}

const CREATE_ROUTINE = /^\s*create\s+(?:or\s+replace\s+)?(?:function|procedure)\b/i;
/** Statements whose literals are data written to a table. */
const DATA_STATEMENT = /^\s*(?:with\b[\s\S]*?\b)?(?:insert\s+into|update)\b/i;
/** Table definitions and changes, where a DEFAULT clause holds a literal. */
const TABLE_STATEMENT =
  /^\s*(?:create|alter)\s+(?:(?:global\s+|local\s+)?(?:temp(?:orary)?\s+)?|unlogged\s+)?table\b/i;
const LOCALE_KEY = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;

/** A JSON object keyed by locale tags with string values: a dictionary row's names per language. */
function isLocaleNameMap(text: string): boolean {
  if (!/^\s*\{/.test(text)) return false;
  try {
    const value: unknown = JSON.parse(text);
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
    const entries = Object.entries(value as Record<string, unknown>);
    return entries.length > 0 && entries.every(([k, v]) => LOCALE_KEY.test(k) && typeof v === 'string');
  } catch {
    return false;
  }
}

/** The literals of DEFAULT clauses in a table statement: the literal right after DEFAULT. */
function defaultLiterals(code: string): SqlLiteral[] {
  const plain = withoutComments(code);
  return sqlStringLiterals(code).filter((literal) =>
    /\bdefault\s*(?:\(\s*)?$/i.test(plain.slice(0, literal.offset).replace(/\s*[eE]$/, '')),
  );
}
const CREATE_VIEW =
  /^\s*create\s+(?:or\s+replace\s+)?(?:temp(?:orary)?\s+)?(?:recursive\s+)?(?:materialized\s+)?view\b/i;

/** Display text in the functions, procedures and views of one migration. */
export function findDisplayTextInMigration(fileName: string, sql: string): DisplayTextFinding[] {
  const found: DisplayTextFinding[] = [];
  const report = (offset: number, text: string) => {
    if (!looksLikeDisplayText(text)) return;
    found.push({ file: fileName, ...lineAndColumn(sql, offset), text });
  };
  for (const statement of sqlStatements(sql)) {
    const plain = withoutComments(statement.text);
    if (CREATE_ROUTINE.test(plain)) {
      // The body is a dollar-quoted string after AS; its code is scanned, not the string itself.
      const body = /\bas\s+(\$[A-Za-z_]*\$)/i.exec(plain);
      if (body) {
        const tag = body[1] as string;
        const open = body.index + body[0].length;
        const close = statement.text.indexOf(tag, open);
        const code = statement.text.slice(open, close === -1 ? undefined : close);
        for (const literal of sqlStringLiterals(code))
          report(statement.offset + open + literal.offset, literal.text);
        continue;
      }
      // A SQL-standard body (BEGIN ATOMIC … END): its literals, up to the first `;` of the body.
      const atomic = /\bbegin\s+atomic\b/i.exec(plain);
      if (atomic) {
        const open = atomic.index + atomic[0].length;
        for (const literal of sqlStringLiterals(statement.text.slice(open)))
          report(statement.offset + open + literal.offset, literal.text);
        continue;
      }
      // A single-quoted body after AS: unquoted, then scanned as code.
      const quoted = /\bas\s+'/i.exec(plain);
      if (quoted) {
        const literal = sqlStringLiterals(statement.text.slice(quoted.index + quoted[0].length - 1))[0];
        if (!literal) continue;
        const open = statement.offset + quoted.index + quoted[0].length;
        for (const inner of sqlStringLiterals(literal.text)) report(open + inner.offset, inner.text);
      }
    } else if (DATA_STATEMENT.test(plain)) {
      for (const literal of sqlStringLiterals(statement.text)) {
        if (!isLocaleNameMap(literal.text)) report(statement.offset + literal.offset, literal.text);
      }
    } else if (TABLE_STATEMENT.test(plain)) {
      for (const literal of defaultLiterals(statement.text)) {
        if (!isLocaleNameMap(literal.text)) report(statement.offset + literal.offset, literal.text);
      }
    } else if (CREATE_VIEW.test(plain)) {
      for (const literal of sqlStringLiterals(statement.text))
        report(statement.offset + literal.offset, literal.text);
    }
  }
  return found;
}

// ------------------------------------------------------------------------------------------- TypeScript

const LOG_METHODS: ReadonlySet<string> = new Set(['trace', 'debug', 'info', 'warn', 'error', 'fatal']);
const SQL_HELPERS: ReadonlySet<string> = new Set(['raw', 'lit', 'ref', 'id', 'table', 'join']);

function isErrorName(name: string): boolean {
  return name === 'Error' || name.endsWith('Error');
}

/** Whether string literals among this node's descendants are not display text by construction. */
function exempts(node: ts.Node, sf: ts.SourceFile): boolean {
  if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node) || ts.isLiteralTypeNode(node)) return true;
  if (ts.isExternalModuleReference(node) || ts.isImportTypeNode(node)) return true;
  if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && isErrorName(node.expression.text))
    return true;
  if (ts.isCallExpression(node)) {
    const callee = node.expression;
    if (callee.kind === ts.SyntaxKind.ImportKeyword) return true;
    if (ts.isIdentifier(callee) && (isErrorName(callee.text) || callee.text === 'require')) return true;
    if (callee.kind === ts.SyntaxKind.SuperKeyword) {
      const cls = ts.findAncestor(node, ts.isClassLike);
      const base = cls?.heritageClauses
        ?.find((h) => h.token === ts.SyntaxKind.ExtendsKeyword)
        ?.types[0]?.expression.getText(sf);
      if (base && isErrorName(base.split('.').pop() ?? '')) return true;
    }
    if (ts.isPropertyAccessExpression(callee)) {
      const method = callee.name.text;
      const target = callee.expression.getText(sf);
      if (LOG_METHODS.has(method) && /(^|\.)(log|logger)$/i.test(target)) return true;
      if (target === 'console') return true;
      if (method === 'write' && /^process\.(stdout|stderr)$/.test(target)) return true;
      if (target === 'sql' && SQL_HELPERS.has(method)) return true;
    }
  }
  return false;
}

function isPropertyName(node: ts.Node): boolean {
  const p = node.parent;
  if (!p) return false;
  if (
    (ts.isPropertyAssignment(p) ||
      ts.isPropertySignature(p) ||
      ts.isPropertyDeclaration(p) ||
      ts.isMethodDeclaration(p) ||
      ts.isEnumMember(p)) &&
    p.name === node
  ) {
    return true;
  }
  return ts.isElementAccessExpression(p) && p.argumentExpression === node;
}

function isSqlTag(tag: ts.Expression, sf: ts.SourceFile): boolean {
  return /^sql(\.\w+)?(<[\s\S]*>)?$/.test(tag.getText(sf));
}

/** Display text in one TypeScript source file. */
export function findDisplayTextInSource(fileName: string, source: string): DisplayTextFinding[] {
  const kind = fileName.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, kind);
  const found: DisplayTextFinding[] = [];
  const at = (pos: number, text: string) => {
    const { line, character } = sf.getLineAndCharacterOfPosition(pos);
    found.push({ file: fileName, line: line + 1, column: character + 1, text });
  };

  const visit = (node: ts.Node, exempt: boolean): void => {
    const skip = exempt || exempts(node, sf);
    if (ts.isTaggedTemplateExpression(node) && isSqlTag(node.tag, sf)) {
      // SQL in TypeScript: its own string literals are checked like a function body.
      const template = node.template;
      const pieces = ts.isNoSubstitutionTemplateLiteral(template)
        ? [{ text: template.text, pos: template.getStart(sf) + 1 }]
        : [
            { text: template.head.text, pos: template.head.getStart(sf) + 1 },
            ...template.templateSpans.map((s) => ({ text: s.literal.text, pos: s.literal.getStart(sf) + 1 })),
          ];
      if (!skip) {
        for (const piece of pieces) {
          for (const literal of sqlStringLiterals(piece.text)) {
            if (looksLikeDisplayText(literal.text)) at(piece.pos + literal.offset, literal.text);
          }
        }
      }
      if (!ts.isNoSubstitutionTemplateLiteral(template)) {
        for (const span of template.templateSpans) visit(span.expression, skip);
      }
      return;
    }
    if (!skip && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))) {
      if (!isPropertyName(node) && looksLikeDisplayText(node.text)) at(node.getStart(sf), node.text);
    }
    if (!skip && ts.isTemplateExpression(node)) {
      const text = [node.head.text, ...node.templateSpans.map((s) => s.literal.text)].join('…');
      if (looksLikeDisplayText(text)) at(node.getStart(sf), text);
    }
    ts.forEachChild(node, (child) => visit(child, skip));
  };
  visit(sf, false);
  return found;
}

// --------------------------------------------------------------------------------------------- scan

export interface DisplayTextScan {
  /** Findings not covered by an exception or an excluded path. */
  findings: DisplayTextFinding[];
  /** Exceptions whose file exists but whose line holds no finding. */
  stale: DisplayTextException[];
  /** Exceptions and excluded paths without a reason of at least three letters. */
  unexplained: string[];
}

export interface DisplayTextOptions {
  directories?: readonly string[];
  migrations?: string;
  exceptions?: readonly DisplayTextException[];
  excluded?: readonly { path: string; reason: string }[];
}

function filesUnder(root: string, dir: string, pattern: RegExp): string[] {
  const abs = path.join(root, dir);
  if (!existsSync(abs)) return [];
  return readdirSync(abs, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && pattern.test(e.name))
    .map((e) => path.relative(root, path.join(e.parentPath, e.name)).split(path.sep).join('/'))
    .sort();
}

function hasReason(reason: string): boolean {
  return reason.replace(/[^\p{L}]/gu, '').length >= 3;
}

/** Scans the repository at `root` (see the file comment). */
export function scanDisplayText(root: string, options: DisplayTextOptions = {}): DisplayTextScan {
  const directories = options.directories ?? DISPLAY_TEXT_DIRECTORIES;
  const migrations = options.migrations ?? MIGRATIONS_DIRECTORY;
  const exceptions = options.exceptions ?? DISPLAY_TEXT_EXCEPTIONS;
  const excluded = options.excluded ?? EXCLUDED_PATHS;
  const isExcluded = (file: string) =>
    excluded.some((x) => (x.path.endsWith('/') ? file.startsWith(x.path) : file === x.path));

  const all: DisplayTextFinding[] = [];
  for (const dir of directories) {
    for (const file of filesUnder(root, dir, /\.tsx?$/)) {
      if (/\.(test|spec)\.tsx?$/.test(file) || file.endsWith('.d.ts') || isExcluded(file)) continue;
      all.push(...findDisplayTextInSource(file, readFileSync(path.join(root, file), 'utf8')));
    }
  }
  for (const file of filesUnder(root, migrations, /\.sql$/)) {
    if (isExcluded(file)) continue;
    all.push(...findDisplayTextInMigration(file, readFileSync(path.join(root, file), 'utf8')));
  }

  const key = (file: string, line: number) => `${file}:${line}`;
  const excepted = new Set(exceptions.map((e) => key(e.file, e.line)));
  const flagged = new Set(all.map((f) => key(f.file, f.line)));
  return {
    findings: all.filter((f) => !excepted.has(key(f.file, f.line))),
    stale: exceptions.filter(
      (e) => existsSync(path.join(root, e.file)) && !isExcluded(e.file) && !flagged.has(key(e.file, e.line)),
    ),
    unexplained: [
      ...exceptions.filter((e) => !hasReason(e.reason)).map((e) => key(e.file, e.line)),
      ...excluded.filter((x) => !hasReason(x.reason)).map((x) => x.path),
    ],
  };
}
