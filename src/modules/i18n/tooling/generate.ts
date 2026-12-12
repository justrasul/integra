import path from 'node:path';
import { FONT_CSS_FILE } from '../fonts';
import { isPlainObject, type LocalesOnDisk, SOURCE_LOCALE } from './files';
import { renderFontCss } from './font-css';
import { IMPORT_MAP_FILE, renderImportMap } from './import-map';
import { type NestedMessages, PSEUDO_LOCALES, pseudoCatalog, pseudoDescriptor } from './pseudo';

// Everything `pnpm i18n:pseudo` derives from the source files, as one plan. The CLI writes the plan;
// the linter recomputes it and fails when a committed file differs.

export interface GeneratedFile {
  /** Path relative to the repository root. */
  path: string;
  /** JSON files are compared by value; source files by their Biome-formatted text. */
  kind: 'json' | 'text';
  content: string;
  /** For JSON files: the value written. */
  value?: unknown;
}

export function isPseudoTag(tag: string): boolean {
  return PSEUDO_LOCALES.some((spec) => spec.tag === tag);
}

function sourceNamespaces(disk: LocalesOnDisk): Map<string, NestedMessages> {
  const source = disk.locales.get(SOURCE_LOCALE);
  if (!source) throw new Error(`locales/${SOURCE_LOCALE} is missing`);
  const namespaces = new Map<string, NestedMessages>();
  for (const [name, file] of source.namespaces) {
    if (file.error || !isPlainObject(file.data)) {
      throw new Error(`${path.relative(process.cwd(), file.file)} is not a JSON object: ${file.error ?? ''}`);
    }
    namespaces.set(name, file.data as NestedMessages);
  }
  return namespaces;
}

function json(relPath: string, value: unknown): GeneratedFile {
  return { path: relPath, kind: 'json', content: `${JSON.stringify(value, null, 2)}\n`, value };
}

/** Pseudo-locale files derived from the English catalogs. Paths are relative to the locales root. */
export function planPseudoLocales(disk: LocalesOnDisk): GeneratedFile[] {
  const namespaces = sourceNamespaces(disk);
  const files: GeneratedFile[] = [];
  for (const spec of PSEUDO_LOCALES) {
    files.push(json(`${spec.tag}/locale.json`, pseudoDescriptor(spec)));
    for (const [name, messages] of namespaces) {
      files.push(json(`${spec.tag}/messages/${name}.json`, pseudoCatalog(messages, spec)));
    }
  }
  return files;
}

/** The import map and the font CSS. Paths are relative to the repository root. */
export function planSources(cwd: string, disk: LocalesOnDisk): GeneratedFile[] {
  const namespaces = [...sourceNamespaces(disk).keys()];
  const listing = [...disk.locales.values()]
    .filter((l) => !isPseudoTag(l.tag))
    .map((l) => ({ tag: l.tag, namespaces: [...l.namespaces.keys()] }));
  for (const spec of PSEUDO_LOCALES) listing.push({ tag: spec.tag, namespaces });
  return [
    { path: IMPORT_MAP_FILE, kind: 'text', content: renderImportMap(listing) },
    { path: FONT_CSS_FILE, kind: 'text', content: renderFontCss(cwd) },
  ];
}
