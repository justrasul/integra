import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { type MessageFormatElement, TYPE } from '@formatjs/icu-messageformat-parser';
import { localeDescriptorSchema } from '../descriptor';
import { type DisplayTextOptions, scanDisplayText } from './display-text';
import { scanErrorCodes } from './error-codes';
import {
  flattenMessages,
  formatWithBiome,
  isPlainObject,
  type LocalesOnDisk,
  readLocalesDir,
  SOURCE_LOCALE,
} from './files';
import { isPseudoTag, planPseudoLocales, planSources } from './generate';
import { type HardcodedFinding, SCANNED_DIRECTORIES, scanDirectories } from './hardcoded';
import {
  type ArgumentType,
  collectArguments,
  collectChoices,
  describeArguments,
  literalText,
  parseMessage,
  pluralCategoriesOf,
} from './icu';
import { LOCALE_TAG, NAMESPACE_NAME } from './import-map';

// The i18n lint (`pnpm i18n:lint`, ADR 0009 §6). Errors fail the build; warnings are printed only.
//
// Catalogs     same namespaces and keys as English in every real locale; string values only; no
//              empty messages; ICU syntax parses; every plural/select has `other`; plurals cover the
//              locale's CLDR categories; placeholders (names and types) and select options match
//              English. Warnings: copies of English (allowlist in locales/untranslated-allowlist.json),
//              unused plural categories, date/time/currency formatting inside messages, stale
//              translator descriptions.
// Locales      locale.json valid, tag equals the directory, plural categories equal Intl's, exactly
//              one source locale and it is English. Warning: formatLocale without Intl data.
// Generated    pseudo-locales, the import map and fonts.css equal what `pnpm i18n:pseudo` produces.
// Components   no hard-coded user-facing text in src/app and src/components (see hardcoded.ts).
// Error codes  every literal code in `new DomainError('errors.…')` / `new ConflictError(…)` under src/
//              is a message key in the errors namespace (see error-codes.ts).
// Display text no phrase of a human language in the functions and views of db/migrations or in the
//              server modules (src/modules, src/worker): they return codes, IDs and ordinals; exceptions
//              by file and line with a reason, stale exceptions fail too (see display-text.ts).

export type Severity = 'error' | 'warning';

export interface LintIssue {
  severity: Severity;
  rule: string;
  /** Path relative to the repository root. */
  file: string;
  key?: string;
  line?: number;
  column?: number;
  message: string;
}

export interface LintOptions {
  /** Repository root: paths in the report are relative to it. */
  cwd: string;
  /** Default: <cwd>/locales. */
  localesRoot?: string;
  /** Compare the pseudo-locales with a fresh generation (default true). */
  checkPseudo?: boolean;
  /** Compare the import map and fonts.css with a fresh generation (default true). */
  checkGeneratedSources?: boolean;
  /** Directories scanned for hard-coded strings, relative to cwd; [] to skip. */
  scanDirectories?: readonly string[];
  /** Directories scanned for DomainError codes, relative to cwd (default ['src']); [] to skip. */
  errorCodeDirectories?: readonly string[];
  /** The display-text scan of migrations and server modules (default: display-text.ts); false to skip. */
  displayText?: DisplayTextOptions | false;
}

export interface LintResult {
  issues: LintIssue[];
  errors: number;
  warnings: number;
}

export const ALLOWLIST_FILE = 'untranslated-allowlist.json';
export const DESCRIPTIONS_FILE = 'descriptions.json';

interface Allowlist {
  values: Set<string>;
  keys: Set<string>;
}

interface ParsedMessage {
  text: string;
  ast?: MessageFormatElement[];
}

type Catalog = Map<string, ParsedMessage>;

class Collector {
  readonly issues: LintIssue[] = [];
  constructor(private readonly cwd: string) {}

  add(severity: Severity, rule: string, file: string, message: string, extra: Partial<LintIssue> = {}): void {
    const rel = path.isAbsolute(file) ? path.relative(this.cwd, file) : file;
    this.issues.push({ severity, rule, file: rel.split(path.sep).join('/'), message, ...extra });
  }
  error(rule: string, file: string, message: string, extra?: Partial<LintIssue>): void {
    this.add('error', rule, file, message, extra);
  }
  warn(rule: string, file: string, message: string, extra?: Partial<LintIssue>): void {
    this.add('warning', rule, file, message, extra);
  }
}

// ------------------------------------------------------------------------------------- locale.json

function checkDescriptors(disk: LocalesOnDisk, out: Collector): void {
  const sources: string[] = [];
  for (const locale of disk.locales.values()) {
    const file = path.join(locale.dir, 'locale.json');
    if (!LOCALE_TAG.test(locale.tag)) {
      out.error(
        'locale-tag',
        locale.dir,
        `Directory name "${locale.tag}" is not a BCP 47 tag such as kk or kk-Latn`,
      );
    }
    if (locale.descriptorError) {
      out.error('locale-json', file, `Cannot read locale.json: ${locale.descriptorError}`);
      continue;
    }
    const parsed = localeDescriptorSchema.safeParse(locale.descriptor);
    if (!parsed.success) {
      const problems = parsed.error.issues
        .map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`)
        .join('; ');
      out.error('locale-json', file, `Invalid locale.json: ${problems}`);
      continue;
    }
    const d = parsed.data;
    if (d.tag !== locale.tag)
      out.error('locale-json', file, `tag is "${d.tag}" but the directory is "${locale.tag}"`);
    if (d.status === 'source') sources.push(locale.tag);
    if (d.status === 'pseudo' && !isPseudoTag(locale.tag)) {
      out.error('locale-json', file, 'status "pseudo" is reserved for generated pseudo-locales');
    }

    for (const type of ['cardinal', 'ordinal'] as const) {
      const expected = pluralCategoriesOf(locale.tag, type).sort();
      const declared = [...d.pluralCategories[type]].sort();
      if (!isDeepStrictEqual(expected, declared)) {
        out.error(
          'locale-plurals',
          file,
          `pluralCategories.${type} is [${declared.join(', ')}] but CLDR (Intl) has [${expected.join(', ')}]`,
        );
      }
    }

    try {
      const requested = new Intl.Locale(d.formatLocale);
      const resolved = new Intl.Locale(new Intl.NumberFormat(d.formatLocale).resolvedOptions().locale);
      if (
        requested.language !== resolved.language ||
        (requested.region && requested.region !== resolved.region)
      ) {
        out.warn(
          'format-locale',
          file,
          `formatLocale "${d.formatLocale}" has no Intl data here and resolves to "${resolved.baseName}"`,
        );
      }
    } catch {
      out.error('locale-json', file, `formatLocale "${d.formatLocale}" is not a valid locale tag`);
    }
  }
  if (sources.length !== 1 || sources[0] !== SOURCE_LOCALE) {
    out.error(
      'source-locale',
      disk.root,
      `Exactly one locale must have status "source" and it must be "${SOURCE_LOCALE}"; found [${sources.join(', ')}]`,
    );
  }
}

// ------------------------------------------------------------------------------------------ catalogs

function readCatalog(locale: string, disk: LocalesOnDisk, out: Collector): Map<string, Catalog> {
  const catalogs = new Map<string, Catalog>();
  const onDisk = disk.locales.get(locale);
  if (!onDisk) return catalogs;
  for (const [ns, file] of onDisk.namespaces) {
    if (!NAMESPACE_NAME.test(ns)) {
      out.error(
        'catalog-json',
        file.file,
        `Namespace file name "${ns}" must be camelCase letters and digits`,
      );
    }
    if (file.error || !isPlainObject(file.data)) {
      out.error('catalog-json', file.file, `Not a JSON object: ${file.error ?? typeof file.data}`);
      continue;
    }
    const { messages, invalid } = flattenMessages(file.data, ns);
    for (const [key, reason] of invalid) out.error('invalid-value', file.file, reason, { key });
    const catalog: Catalog = new Map();
    for (const [key, text] of messages) {
      const entry: ParsedMessage = { text };
      if (text.trim() === '') {
        out.error('empty-message', file.file, 'Message is empty', { key });
      } else {
        try {
          entry.ast = parseMessage(text);
        } catch (error) {
          out.error(
            'icu-syntax',
            file.file,
            `ICU syntax error: ${error instanceof Error ? error.message : error}`,
            {
              key,
            },
          );
        }
      }
      catalog.set(key, entry);
    }
    catalogs.set(ns, catalog);
  }
  return catalogs;
}

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  return isDeepStrictEqual([...new Set(a)].sort(), [...new Set(b)].sort());
}

function checkMessage(
  locale: string,
  key: string,
  file: string,
  message: ParsedMessage,
  source: ParsedMessage | undefined,
  out: Collector,
): void {
  const ast = message.ast;
  if (!ast) return;
  for (const choice of collectChoices(ast)) {
    const label = `{${choice.argument}, ${choice.kind}}`;
    if (!choice.options.includes('other')) {
      out.error('missing-other', file, `${label} has no "other" option`, { key });
    }
    if (choice.kind === 'select') continue;
    const categories = pluralCategoriesOf(locale, choice.kind === 'plural' ? 'cardinal' : 'ordinal');
    const keywords = choice.options.filter((o) => !o.startsWith('='));
    const missing = categories.filter((c) => !keywords.includes(c));
    const unused = keywords.filter((k) => !categories.includes(k));
    if (missing.length > 0) {
      out.error('plural-categories', file, `${label} lacks ${missing.join(', ')} needed in ${locale}`, {
        key,
      });
    }
    if (unused.length > 0) {
      out.warn('plural-unused', file, `${label} has ${unused.join(', ')}, never used in ${locale}`, { key });
    }
  }

  if (!source?.ast || source === message) return;
  const args = collectArguments(ast);
  const sourceArgs = collectArguments(source.ast);
  if (describeArguments(args) !== describeArguments(sourceArgs)) {
    out.error(
      'placeholders',
      file,
      `Placeholders differ from ${SOURCE_LOCALE}: [${describeArguments(args)}] vs [${describeArguments(sourceArgs)}]`,
      { key },
    );
  }
  const selects = (m: MessageFormatElement[]) =>
    new Map(
      collectChoices(m)
        .filter((c) => c.kind === 'select')
        .map((c) => [c.argument, c.options]),
    );
  const sourceSelects = selects(source.ast);
  for (const [argument, options] of selects(ast)) {
    const expected = sourceSelects.get(argument);
    if (expected && !sameSet(options, expected)) {
      out.error(
        'select-options',
        file,
        `{${argument}, select} options [${options.join(', ')}] differ from ${SOURCE_LOCALE} [${expected.join(', ')}]`,
        { key },
      );
    }
  }
}

const SERVER_FORMATTED: ReadonlySet<ArgumentType> = new Set(['date', 'time']);

function hasCurrencySkeleton(ast: MessageFormatElement[]): boolean {
  let found = false;
  const visit = (elements: MessageFormatElement[]) => {
    for (const el of elements) {
      if (el.type === TYPE.number && el.style) {
        const style = typeof el.style === 'string' ? el.style : JSON.stringify(el.style);
        if (/currency/i.test(style)) found = true;
      }
      if (el.type === TYPE.select || el.type === TYPE.plural) {
        for (const option of Object.values(el.options)) visit(option.value);
      } else if (el.type === TYPE.tag) {
        visit(el.children);
      }
    }
  };
  visit(ast);
  return found;
}

function checkSourceOnly(key: string, file: string, message: ParsedMessage, out: Collector): void {
  if (!message.ast) return;
  for (const [name, types] of collectArguments(message.ast)) {
    const formatted = [...types].filter((t) => SERVER_FORMATTED.has(t));
    if (formatted.length > 0) {
      out.warn(
        'format-in-message',
        file,
        `{${name}, ${formatted.join('|')}} formats with the message locale, not formatLocale; use formatDate on the server and pass a string`,
        { key },
      );
    }
  }
  if (hasCurrencySkeleton(message.ast)) {
    out.warn(
      'format-in-message',
      file,
      'Currency formatting inside a message; use formatMoney and pass a string',
      {
        key,
      },
    );
  }
}

function readAllowlist(root: string, out: Collector): Allowlist {
  const file = path.join(root, ALLOWLIST_FILE);
  const allowlist: Allowlist = { values: new Set(), keys: new Set() };
  if (!existsSync(file)) return allowlist;
  try {
    const data: unknown = JSON.parse(readFileSync(file, 'utf8'));
    if (!isPlainObject(data)) throw new Error('expected an object with "values" and "keys" arrays');
    for (const field of ['values', 'keys'] as const) {
      const list = data[field] ?? [];
      if (!Array.isArray(list) || list.some((v) => typeof v !== 'string')) {
        throw new Error(`"${field}" must be an array of strings`);
      }
      for (const v of list as string[]) allowlist[field].add(v);
    }
  } catch (error) {
    out.error(
      'allowlist',
      file,
      `Cannot read the allowlist: ${error instanceof Error ? error.message : error}`,
    );
  }
  return allowlist;
}

function checkDescriptions(root: string, source: Map<string, Catalog>, out: Collector): void {
  const file = path.join(root, SOURCE_LOCALE, DESCRIPTIONS_FILE);
  if (!existsSync(file)) return;
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    out.error('descriptions', file, `Cannot read: ${error instanceof Error ? error.message : error}`);
    return;
  }
  if (!isPlainObject(data)) {
    out.error('descriptions', file, 'Expected an object of "namespace.key": "note for translators"');
    return;
  }
  for (const [key, note] of Object.entries(data)) {
    if (key.startsWith('$')) continue; // "$comment" and similar
    const ns = key.split('.')[0] ?? '';
    if (typeof note !== 'string' || note.trim() === '') {
      out.error('descriptions', file, 'Description must be a non-empty string', { key });
    } else if (!source.get(ns)?.has(key)) {
      out.warn('descriptions', file, 'Description for a key that no longer exists', { key });
    }
  }
}

/** Checks every catalog against English; returns the English catalogs for later checks. */
function checkCatalogs(disk: LocalesOnDisk, out: Collector): Map<string, Catalog> {
  const allowlist = readAllowlist(disk.root, out);
  const source = readCatalog(SOURCE_LOCALE, disk, out);
  const sourceDir = disk.locales.get(SOURCE_LOCALE);
  if (!sourceDir) {
    out.error('source-locale', disk.root, `locales/${SOURCE_LOCALE} is missing`);
    return source;
  }
  if (source.size === 0) out.error('missing-namespace', sourceDir.dir, 'The source locale has no catalogs');

  for (const [ns, catalog] of source) {
    const file = sourceDir.namespaces.get(ns)?.file ?? sourceDir.dir;
    for (const [key, message] of catalog) {
      checkMessage(SOURCE_LOCALE, key, file, message, undefined, out);
      checkSourceOnly(key, file, message, out);
    }
  }
  checkDescriptions(disk.root, source, out);

  for (const locale of disk.locales.values()) {
    if (locale.tag === SOURCE_LOCALE || isPseudoTag(locale.tag)) continue;
    const catalogs = readCatalog(locale.tag, disk, out);
    const messagesDir = path.join(locale.dir, 'messages');
    for (const ns of source.keys()) {
      if (!locale.namespaces.has(ns)) {
        out.error('missing-namespace', path.join(messagesDir, `${ns}.json`), `Namespace "${ns}" is missing`);
      }
    }
    for (const [ns, catalog] of catalogs) {
      const file = locale.namespaces.get(ns)?.file ?? messagesDir;
      const sourceCatalog = source.get(ns);
      if (!sourceCatalog) {
        out.error('extra-namespace', file, `Namespace "${ns}" does not exist in ${SOURCE_LOCALE}`);
        continue;
      }
      for (const key of sourceCatalog.keys()) {
        if (!catalog.has(key))
          out.error('missing-key', file, `Missing; ${SOURCE_LOCALE} has this key`, { key });
      }
      for (const [key, message] of catalog) {
        const sourceMessage = sourceCatalog.get(key);
        if (!sourceMessage) {
          out.error('extra-key', file, `Key does not exist in ${SOURCE_LOCALE}`, { key });
          continue;
        }
        checkMessage(locale.tag, key, file, message, sourceMessage, out);
        const hasText = message.ast ? /\p{L}/u.test(literalText(message.ast)) : false;
        if (
          hasText &&
          message.text === sourceMessage.text &&
          !allowlist.values.has(message.text) &&
          !allowlist.keys.has(key)
        ) {
          out.warn('untranslated', file, `Same text as ${SOURCE_LOCALE}: "${message.text.slice(0, 60)}"`, {
            key,
          });
        }
      }
    }
  }
  return source;
}

// ----------------------------------------------------------------------------------------- generated

function checkPseudoLocales(disk: LocalesOnDisk, out: Collector): void {
  let planned: ReturnType<typeof planPseudoLocales>;
  try {
    planned = planPseudoLocales(disk);
  } catch (error) {
    out.error(
      'pseudo-stale',
      disk.root,
      `Cannot generate pseudo-locales: ${error instanceof Error ? error.message : error}`,
    );
    return;
  }
  const expected = new Set(planned.map((f) => f.path));
  for (const file of planned) {
    const target = path.join(disk.root, file.path);
    if (!existsSync(target)) {
      out.error('pseudo-stale', target, 'Missing; run `pnpm i18n:pseudo`');
      continue;
    }
    let actual: unknown;
    try {
      actual = JSON.parse(readFileSync(target, 'utf8'));
    } catch {
      actual = undefined;
    }
    if (!isDeepStrictEqual(actual, file.value)) {
      out.error('pseudo-stale', target, 'Out of date with the English catalogs; run `pnpm i18n:pseudo`');
    }
  }
  for (const locale of disk.locales.values()) {
    if (!isPseudoTag(locale.tag)) continue;
    for (const [ns, file] of locale.namespaces) {
      if (!expected.has(`${locale.tag}/messages/${ns}.json`)) {
        out.error('pseudo-stale', file.file, 'Namespace no longer exists in English; run `pnpm i18n:pseudo`');
      }
    }
  }
}

function checkGeneratedSources(cwd: string, disk: LocalesOnDisk, out: Collector): void {
  let planned: ReturnType<typeof planSources>;
  try {
    planned = planSources(cwd, disk);
  } catch (error) {
    out.error(
      'generated-stale',
      disk.root,
      `Cannot generate sources: ${error instanceof Error ? error.message : error}`,
    );
    return;
  }
  for (const file of planned) {
    const target = path.join(cwd, file.path);
    const actual = existsSync(target) ? readFileSync(target, 'utf8') : undefined;
    if (actual === undefined || actual !== formatWithBiome(file.content, file.path, cwd)) {
      out.error('generated-stale', target, 'Out of date with locales/; run `pnpm i18n:pseudo`');
    }
  }
}

function checkErrorCodes(
  cwd: string,
  directories: readonly string[],
  source: Map<string, Catalog>,
  out: Collector,
): void {
  const keys = new Set<string>();
  for (const catalog of source.values()) for (const key of catalog.keys()) keys.add(key);
  for (const thrown of scanErrorCodes(cwd, directories)) {
    const where = { line: thrown.line, column: thrown.column };
    if (!thrown.code.startsWith('errors.')) {
      out.error('error-code', thrown.file, `"${thrown.code}" must be a key in the errors namespace`, where);
    } else if (!keys.has(thrown.code)) {
      out.error(
        'error-code',
        thrown.file,
        `"${thrown.code}" is not in locales/${SOURCE_LOCALE}/messages/errors.json`,
        where,
      );
    }
  }
}

function checkComponents(cwd: string, directories: readonly string[], out: Collector): void {
  for (const finding of scanDirectories(cwd, directories) as HardcodedFinding[]) {
    out.error(finding.rule, finding.file, finding.message, { line: finding.line, column: finding.column });
  }
}

function checkDisplayText(cwd: string, options: DisplayTextOptions, out: Collector): void {
  const scan = scanDisplayText(cwd, options);
  for (const f of scan.findings) {
    out.error(
      'display-text',
      f.file,
      `"${f.text.slice(0, 80)}" reads as display text; return a code and render it from the catalogs, or add an exception with a reason (display-text.ts)`,
      { line: f.line, column: f.column },
    );
  }
  for (const e of scan.stale) {
    out.error(
      'display-text-stale',
      e.file,
      'The exception no longer matches a finding on this line; remove or move it',
      {
        line: e.line,
      },
    );
  }
  for (const where of scan.unexplained) {
    out.error('display-text-reason', where, 'An exception or excluded path needs a reason');
  }
}

// ----------------------------------------------------------------------------------------------- run

export function lintI18n(options: LintOptions): LintResult {
  const { cwd } = options;
  const out = new Collector(cwd);
  const localesRoot = options.localesRoot ?? path.join(cwd, 'locales');
  if (!existsSync(localesRoot)) {
    out.error('source-locale', localesRoot, 'The locales directory does not exist');
  } else {
    const disk = readLocalesDir(localesRoot);
    checkDescriptors(disk, out);
    const source = checkCatalogs(disk, out);
    if (options.checkPseudo ?? true) checkPseudoLocales(disk, out);
    if (options.checkGeneratedSources ?? true) checkGeneratedSources(cwd, disk, out);
    checkErrorCodes(cwd, options.errorCodeDirectories ?? ['src'], source, out);
  }
  checkComponents(cwd, options.scanDirectories ?? SCANNED_DIRECTORIES, out);
  if (options.displayText !== false) checkDisplayText(cwd, options.displayText ?? {}, out);

  const issues = out.issues.sort(
    (a, b) =>
      Number(a.severity === 'warning') - Number(b.severity === 'warning') ||
      a.file.localeCompare(b.file) ||
      (a.line ?? 0) - (b.line ?? 0) ||
      (a.key ?? '').localeCompare(b.key ?? ''),
  );
  return {
    issues,
    errors: issues.filter((i) => i.severity === 'error').length,
    warnings: issues.filter((i) => i.severity === 'warning').length,
  };
}

/** A plain-text report grouped by file, errors first. */
export function formatReport(result: LintResult): string {
  const lines: string[] = [];
  let currentFile: string | undefined;
  for (const issue of result.issues) {
    if (issue.file !== currentFile) {
      currentFile = issue.file;
      lines.push('', issue.file);
    }
    const where = issue.line ? `${issue.line}:${issue.column ?? 1}` : (issue.key ?? '');
    lines.push(
      `  ${issue.severity.padEnd(7)} ${issue.rule.padEnd(20)} ${where ? `${where}  ` : ''}${issue.message}`,
    );
  }
  const summary =
    result.errors === 0 && result.warnings === 0
      ? 'i18n lint: no problems.'
      : `i18n lint: ${result.errors} error(s), ${result.warnings} warning(s).`;
  return `${[...lines, '', summary].join('\n').trimStart()}\n`;
}
