import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { readLocalesDir } from '../src/modules/i18n/tooling/files';
import { planPseudoLocales } from '../src/modules/i18n/tooling/generate';
import { scanDirectories, scanSource } from '../src/modules/i18n/tooling/hardcoded';
import { formatReport, type LintIssue, type LintOptions, lintI18n } from '../src/modules/i18n/tooling/lint';

const ROOT = path.resolve(import.meta.dirname, '..');
const FIXTURES = path.join(ROOT, 'tests/fixtures/i18n');
const temps: string[] = [];

afterAll(() => {
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});

/** Lints a locales directory only: no generated sources, no component scan. */
function lintLocales(localesRoot: string, extra: Partial<LintOptions> = {}) {
  return lintI18n({
    cwd: ROOT,
    localesRoot,
    checkPseudo: false,
    checkGeneratedSources: false,
    scanDirectories: [],
    errorCodeDirectories: [],
    ...extra,
  });
}

/** A writable copy of a fixture's locales directory. */
function copyFixture(name: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'tema-i18n-'));
  temps.push(dir);
  const target = path.join(dir, 'locales');
  cpSync(path.join(FIXTURES, name, 'locales'), target, { recursive: true });
  return target;
}

function writePseudoLocales(localesRoot: string): void {
  for (const file of planPseudoLocales(readLocalesDir(localesRoot))) {
    const target = path.join(localesRoot, file.path);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, file.content);
  }
}

const pairs = (issues: LintIssue[], severity: 'error' | 'warning') =>
  issues.filter((i) => i.severity === severity).map((i) => `${i.rule} ${i.key ?? path.basename(i.file)}`);

describe('i18n lint on the real repository', () => {
  it('passes: catalogs, registry, generated files and components are clean', () => {
    const result = lintI18n({ cwd: ROOT });
    expect(formatReport(result)).toBe('i18n lint: no problems.\n');
    expect(result.errors).toBe(0);
  });
});

describe('i18n lint rules', () => {
  it('accepts a valid fixture with plurals, selects, tags and an allowlisted brand', () => {
    const result = lintLocales(path.join(FIXTURES, 'valid/locales'));
    expect(result.issues).toEqual([]);
  });

  it('reports one issue per broken rule in the broken fixture', () => {
    const result = lintLocales(path.join(FIXTURES, 'broken/locales'));
    expect(pairs(result.issues, 'error').sort()).toEqual(
      [
        // English (source) catalog
        'invalid-value common.arrayValue',
        'invalid-value common.dotted.key',
        'icu-syntax common.badSyntax',
        'empty-message common.empty',
        'missing-other common.noOther',
        'plural-categories common.pluralLacksOne',
        // Russian locale.json
        'locale-plurals locale.json',
        // Russian catalogs against English
        'empty-message common.empty',
        'extra-key common.extra',
        'missing-key common.removed',
        'plural-categories common.files',
        'placeholders common.greeting',
        'placeholders common.total',
        'select-options common.role',
        'select-options common.noOther',
        'extra-namespace extraNamespace.json',
        'missing-namespace shop.json',
      ].sort(),
    );
    expect(pairs(result.issues, 'warning').sort()).toEqual(
      [
        'descriptions common.gone',
        'format-in-message common.dueDate',
        'format-in-message common.price',
        'format-locale locale.json',
        'plural-unused common.pluralUnused',
        'untranslated common.copy',
      ].sort(),
    );
    expect(result.errors).toBe(17);
  });

  it('prints a readable report grouped by file', () => {
    const report = formatReport(lintLocales(path.join(FIXTURES, 'broken/locales')));
    expect(report).toContain('tests/fixtures/i18n/broken/locales/ru/messages/common.json');
    expect(report).toMatch(/error\s+placeholders\s+common\.greeting\s+Placeholders differ from en/);
    expect(report.trimEnd().endsWith('i18n lint: 17 error(s), 6 warning(s).')).toBe(true);
  });

  it('reports unreadable JSON, a tag that differs from its directory and a second source locale', () => {
    const root = copyFixture('valid');
    writeFileSync(path.join(root, 'ru/messages/shop.json'), '{ "checkout": ');
    const ru = JSON.parse(readFileSync(path.join(root, 'ru/locale.json'), 'utf8'));
    writeFileSync(path.join(root, 'ru/locale.json'), JSON.stringify({ ...ru, tag: 'kk', status: 'source' }));
    const errors = pairs(lintLocales(root).issues, 'error');
    expect(errors).toContain('catalog-json shop.json');
    expect(errors).toContain('locale-json locale.json');
    expect(errors).toContain('source-locale locales');
  });

  it('reports a broken allowlist and an invalid locale.json', () => {
    const root = copyFixture('valid');
    writeFileSync(path.join(root, 'untranslated-allowlist.json'), '{"values": [1]}');
    writeFileSync(path.join(root, 'ru/locale.json'), '{"tag": "ru"}');
    const errors = pairs(lintLocales(root).issues, 'error');
    expect(errors).toContain('allowlist untranslated-allowlist.json');
    expect(errors).toContain('locale-json locale.json');
  });

  it('accepts up-to-date pseudo-locales and rejects stale or orphaned ones', () => {
    const root = copyFixture('valid');
    writePseudoLocales(root);
    expect(lintLocales(root, { checkPseudo: true }).issues).toEqual([]);

    const stale = path.join(root, 'en-XA/messages/common.json');
    writeFileSync(stale, readFileSync(stale, 'utf8').replace('Ĥééļļöö', 'Hello'));
    writeFileSync(path.join(root, 'ar-XB/messages/orphan.json'), '{}');
    rmSync(path.join(root, 'ar-XB/messages/shop.json'));
    const errors = lintLocales(root, { checkPseudo: true }).issues.filter((i) => i.rule === 'pseudo-stale');
    expect(errors.map((i) => path.relative(root, path.join(ROOT, i.file))).sort()).toEqual(
      ['ar-XB/messages/orphan.json', 'ar-XB/messages/shop.json', 'en-XA/messages/common.json'].sort(),
    );
  });
});

describe('hard-coded string scan', () => {
  it('finds text in JSX, children expressions and user-facing attributes', () => {
    const findings = scanDirectories(path.join(FIXTURES, 'components'));
    expect(findings.filter((f) => f.rule === 'hardcoded-string').map((f) => f.text)).toEqual([
      'Main area',
      'Welcome back',
      'Literal child',
      'Shown when ok',
      'You have items',
      'Search topics',
      'Company logo',
      'Close dialog',
    ]);
    expect(findings.every((f) => f.file === 'src/app/page.tsx')).toBe(true);
  });

  it('requires a reason after i18n-ignore', () => {
    const findings = scanDirectories(path.join(FIXTURES, 'components'));
    expect(findings.filter((f) => f.rule === 'i18n-ignore-reason').map((f) => f.text)).toEqual(['Beta']);
  });

  it('reports line and column, and leaves symbols, numbers and translated text alone', () => {
    const [finding, ...rest] = scanSource('x.tsx', 'const a = (\n  <p>\n    Hello\n  </p>\n);\n');
    expect(rest).toEqual([]);
    expect(finding).toMatchObject({ line: 3, column: 5, text: 'Hello' });
    expect(scanSource('y.tsx', 'const b = <p>{t("k")} · 42 &nbsp; → {count}</p>;')).toEqual([]);
  });

  it('fails the lint run when components contain hard-coded text', () => {
    const result = lintI18n({
      cwd: path.join(FIXTURES, 'components'),
      localesRoot: path.join(FIXTURES, 'valid/locales'),
      checkPseudo: false,
      checkGeneratedSources: false,
    });
    expect(result.errors).toBe(11);
    expect(result.issues.map((i) => `${i.rule} ${i.file}:${i.line}`)).toEqual(
      expect.arrayContaining([
        'hardcoded-string src/app/page.tsx:10',
        'i18n-ignore-reason src/app/page.tsx:23',
      ]),
    );
  });
});

describe('error codes thrown as DomainError', () => {
  it('must be keys of the errors namespace', () => {
    const result = lintI18n({
      cwd: path.join(FIXTURES, 'components'),
      localesRoot: path.join(FIXTURES, 'valid/locales'),
      checkPseudo: false,
      checkGeneratedSources: false,
      scanDirectories: [],
    });
    expect(result.issues.map((i) => `${i.rule} ${i.file}:${i.line} ${i.message}`)).toEqual([
      'error-code src/app/actions.ts:11 "errors.not_in_catalog" is not in locales/en/messages/errors.json',
      'error-code src/app/actions.ts:12 "common.appName" must be a key in the errors namespace',
    ]);
  });
});
