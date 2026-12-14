import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  DISPLAY_TEXT_EXCEPTIONS,
  EXCLUDED_PATHS,
  findDisplayTextInMigration,
  findDisplayTextInSource,
  looksLikeDisplayText,
  scanDisplayText,
} from '../src/modules/i18n/tooling/display-text';
import { lintI18n } from '../src/modules/i18n/tooling/lint';
import { CLARIFY_RULES } from '../src/modules/intake';

// No display text in the database or the server modules (docs/plans/stage-1.md slice 1.3; scanner
// src/modules/i18n/tooling/display-text.ts, run by `pnpm i18n:lint`): the functions and views of every
// migration and the modules under src/modules and src/worker return codes, IDs and ordinals, never a
// phrase for people to read. Exceptions are listed by file and line with a reason; stale ones fail.

const ROOT = path.resolve(import.meta.dirname, '..');
const temps: string[] = [];
afterAll(() => {
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});

const where = (findings: { line: number; text: string }[]) => findings.map((f) => `${f.line} ${f.text}`);
/** Source lines; «name» stands for a template placeholder of that name. */
const code = (lines: string[]) =>
  lines.join('\n').replace(/«(\w+)»/g, (_match, name: string) => `$${'{'}${name}}`);

describe('the repository', () => {
  it('has no display text outside the listed exceptions, and no stale exception', () => {
    const scan = scanDisplayText(ROOT);
    expect(scan.findings).toEqual([]);
    expect(scan.stale).toEqual([]);
    expect(scan.unexplained).toEqual([]);
  });

  it('lists exceptions by file and line with a reason, on files that exist', () => {
    for (const e of DISPLAY_TEXT_EXCEPTIONS) {
      const lines = readFileSync(path.join(ROOT, e.file), 'utf8').split('\n');
      expect(e.line, `${e.file}:${e.line}`).toBeLessThanOrEqual(lines.length);
      expect(e.reason.length, `${e.file}:${e.line}`).toBeGreaterThan(10);
    }
    const keys = DISPLAY_TEXT_EXCEPTIONS.map((e) => `${e.file}:${e.line}`);
    expect(new Set(keys).size).toBe(keys.length);
    for (const x of EXCLUDED_PATHS) {
      expect(existsSync(path.join(ROOT, x.path)), x.path).toBe(true);
      expect(x.reason.length, x.path).toBeGreaterThan(10);
    }
  });

  it('runs in pnpm i18n:lint', () => {
    const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as {
      scripts: Record<string, string>;
    };
    expect(pkg.scripts['i18n:lint']).toBe('tsx src/cli/i18n-lint.ts');
    expect(readFileSync(path.join(ROOT, 'src/cli/i18n-lint.ts'), 'utf8')).toContain(
      'lintI18n({ cwd: process.cwd() })',
    );
  });

  it('returns catalog keys for the clarifying questions', () => {
    const intake = JSON.parse(
      readFileSync(path.join(ROOT, 'locales/en/messages/intake.json'), 'utf8'),
    ) as Record<string, Record<string, string>>;
    for (const rule of CLARIFY_RULES) {
      const [namespace, group, field] = rule.questionKey.split('.');
      expect(namespace).toBe('intake');
      expect(intake[group as string]?.[field as string], rule.questionKey).toEqual(expect.any(String));
    }
  });
});

describe('what reads as display text', () => {
  it.each([
    ['Waiting for review', true],
    ['Ожидает решения', true],
    ['Шешім күтілуде', true],
    ['draft', false],
    ['errors.intake.wrong_state', false],
    ['intake.clarify.ask', false],
    ['tema.topics as t', false],
    ['s.code as to_stage', false],
    ['sort_order, code, company_id nulls first', false],
    ['created_at desc', false],
    ['is not', false],
    ['select id from tema.topics where id = $1', false],
    ['T-2027-000001', false],
    ['a b', false],
    // Review of slice 1.3: single words and a one-letter first word.
    ['Одобрено', true],
    ['Қабылданды', true],
    ['Approved!', true],
    ['Not-assessed', true],
    ['К рассмотрению', true],
    ['I agree', true],
    ['Pending', false],
    ['author', false],
    ['review—pending', false],
    ['Content-Type', false],
    ['X-Request-Id', false],
    ['Asia/Almaty', false],
    ['YYYY-MM-DD', false],
    ['HTTP_…', false],
    ['T-', false],
    ['₸', false],
  ])('%s → %s', (text, expected) => {
    expect(looksLikeDisplayText(text)).toBe(expected);
  });
});

describe('TypeScript', () => {
  it('flags phrases a module would return, in strings, templates and SQL', () => {
    const source = code([
      "export function label() { return 'Waiting for review'; }",
      "const status = { label: 'Ожидает решения' };",
      'const message = `Topic «id» was registered`;',
      "const q = sql`select 'Not assessed' as label from tema.topics`;",
      "const r = sql<{ x: string }>`select case when «a» then 'Under review' end`;",
    ]);
    expect(where(findDisplayTextInSource('src/modules/x/a.ts', source))).toEqual([
      '1 Waiting for review',
      '2 Ожидает решения',
      '3 Topic … was registered',
      '4 Not assessed',
      '5 Under review',
    ]);
  });

  it('leaves log lines, error messages, terminal output, SQL for Kysely, types and keys alone', () => {
    const source = code([
      "import { thing } from 'some module';",
      "log.info({ id }, 'scoring done for the topic');",
      "ctx.log.warn('outbox closed; polling until it is back');",
      "logger.error({ err }, 'database client error');",
      "throw new Error('unreachable: authorised without a role');",
      'class LockTimeoutError extends Error { constructor(ms: number) { super(`gave up waiting «ms» ms`); } }',
      "throw new DomainError('errors.not_found');",
      "db.selectFrom('tema.topics as t').orderBy('t.created_at desc').where('x', 'is not', null);",
      "type Mode = 'not ai assessed';",
      "const o = { 'two words': 1 }; o['two words'];",
      "console.log('the seed is done');",
      "process.stdout.write('usage: pnpm worker');",
      "const order = 'sort_order, code nulls first';",
      "await sql.raw('select now() as the_time');",
      "const p = import('some other module');",
    ]);
    expect(findDisplayTextInSource('src/modules/x/b.ts', source)).toEqual([]);
  });
});

describe('SQL in migrations', () => {
  const migration = [
    "-- a comment with 'Quoted words in a comment'",
    'CREATE OR REPLACE FUNCTION tema.label(s text) RETURNS text LANGUAGE sql AS $$',
    "  SELECT CASE WHEN s = 'open' THEN 'Waiting for review' END",
    '$$;',
    "CREATE VIEW tema.labels AS SELECT 'Not assessed' AS label;",
    'CREATE FUNCTION tema.guard() RETURNS trigger LANGUAGE plpgsql AS $fn$',
    'BEGIN',
    "  -- the author's text is data",
    "  IF TG_OP = 'DELETE' THEN",
    "    RAISE EXCEPTION 'a submission is never deleted' USING ERRCODE = 'TS005';",
    '  END IF;',
    "  ASSERT NEW.id IS NOT NULL, 'the row has no identity';",
    "  NEW.status := 'answered';",
    "  NEW.note := E'It''s a note \\' with escapes';",
    '  RETURN NEW;',
    'END $fn$;',
    'INSERT INTO tema.stages (code, name_i18n) VALUES (\'new\', \'{"en": "New topic"}\');',
    "COMMENT ON FUNCTION tema.guard() IS 'Guards the rows of the table';",
  ].join('\n');

  it('flags phrases in function bodies and views, not in RAISE, ASSERT, comments or other statements', () => {
    expect(where(findDisplayTextInMigration('db/migrations/x.sql', migration))).toEqual([
      '3 Waiting for review',
      '5 Not assessed',
      "14 It's a note ' with escapes",
    ]);
  });
});

describe('SQL data and other routine bodies in migrations (slice 1.3 review)', () => {
  const migration = [
    'INSERT INTO tema.stages (code, name_i18n) VALUES (\'new\', \'{"en": "New topic", "ru": "Новая тема"}\');',
    "UPDATE tema.x SET label = 'Waiting for review' WHERE code = 'open';",
    "CREATE FUNCTION tema.f() RETURNS text LANGUAGE sql AS 'SELECT ''Waiting for review''';",
    "CREATE FUNCTION tema.g() RETURNS text LANGUAGE sql BEGIN ATOMIC SELECT 'Under review'; END;",
    "CREATE MATERIALIZED VIEW tema.mv AS SELECT 'Not assessed' AS l;",
    "ALTER TABLE tema.t ALTER COLUMN c SET DEFAULT 'Under review';",
    "CREATE TABLE tema.u (s text NOT NULL DEFAULT 'open' CHECK (s IN ('open', 'closed')), n text DEFAULT 'Одобрено');",
    "INSERT INTO tema.codes (code, kind) VALUES ('fx_rate', 'number');",
    'INSERT INTO tema.d (code, name_i18n) VALUES (\'x\', \'{"en": "Two words", "note": "Not a locale"}\');',
  ].join('\n');

  it('flags literals of INSERT, UPDATE and DEFAULT and of quoted and atomic bodies; locale name maps pass', () => {
    expect(where(findDisplayTextInMigration('db/migrations/y.sql', migration))).toEqual([
      '2 Waiting for review',
      '3 Waiting for review',
      '4 Under review',
      '5 Not assessed',
      '6 Under review',
      '7 Одобрено',
      '9 {"en": "Two words", "note": "Not a locale"}',
    ]);
  });
});

describe('the i18n lint', () => {
  function repo(files: Record<string, string>): string {
    const dir = mkdtempSync(path.join(tmpdir(), 'tema-display-text-'));
    temps.push(dir);
    for (const [file, content] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
      writeFileSync(path.join(dir, file), content);
    }
    return dir;
  }
  const lint = (cwd: string, exceptions: { file: string; line: number; reason: string }[] = []) =>
    lintI18n({
      cwd,
      localesRoot: path.join(ROOT, 'tests/fixtures/i18n/valid/locales'),
      checkPseudo: false,
      checkGeneratedSources: false,
      scanDirectories: [],
      errorCodeDirectories: [],
      displayText: { exceptions, excluded: [] },
    }).issues.map((i) => `${i.rule} ${i.file}:${i.line ?? 0}`);

  it('fails on display text, on a stale exception and on an exception without a reason', () => {
    const cwd = repo({
      'src/modules/x/a.ts': "export const a = 'Waiting for review';\nexport const b = 'draft';\n",
      'src/worker/w.ts': "export const c = 'Под рассмотрением';\n",
      'db/migrations/20990101000000_x.sql':
        "CREATE FUNCTION tema.f() RETURNS text LANGUAGE sql AS $$ SELECT 'Not assessed' $$;\n",
    });
    expect(lint(cwd)).toEqual([
      'display-text db/migrations/20990101000000_x.sql:1',
      'display-text src/modules/x/a.ts:1',
      'display-text src/worker/w.ts:1',
    ]);
    expect(
      lint(cwd, [
        { file: 'src/modules/x/a.ts', line: 1, reason: 'a fixture of this test' },
        { file: 'src/modules/x/a.ts', line: 2, reason: 'a fixture of this test' },
        { file: 'src/worker/w.ts', line: 1, reason: '' },
      ]),
    ).toEqual([
      'display-text db/migrations/20990101000000_x.sql:1',
      'display-text-stale src/modules/x/a.ts:2',
      'display-text-reason src/worker/w.ts:1:0',
    ]);
  });
});
