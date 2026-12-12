import { readFileSync } from 'node:fs';
import path from 'node:path';

// WCAG 2.2 contrast of the colour tokens in src/app/globals.css (relative luminance, §1.4.3 and
// §1.4.11). Used by tests/design-contrast.test.ts; also runnable for a report:
//   pnpm exec tsx tests/helpers/contrast.ts

export const GLOBALS_CSS = path.resolve(import.meta.dirname, '../../src/app/globals.css');

/** `--color-<name>: #rrggbb;` declarations of the @theme block, by token name. */
export function readColorTokens(css = readFileSync(GLOBALS_CSS, 'utf8')): Record<string, string> {
  const tokens: Record<string, string> = {};
  for (const match of css.matchAll(/--color-([a-z0-9-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)) {
    const [, name, hex] = match;
    if (name && hex) tokens[name] = hex.toLowerCase();
  }
  return tokens;
}

function channel(value: number): number {
  const c = value / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

export function luminance(hex: string): number {
  const n = Number.parseInt(hex.slice(1), 16);
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}

export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** Normal text needs 4.5:1; large text (24 px, or 18.66 px bold) and UI boundaries need 3:1. */
export type PairKind = 'text' | 'large' | 'ui';
export const MINIMUM: Record<PairKind, number> = { text: 4.5, large: 3, ui: 3 };

export interface Pair {
  /** Foreground token, or a literal #rrggbb. */
  fg: string;
  /** Background token, or a literal #rrggbb. */
  bg: string;
  kind: PairKind;
  where: string;
}

/**
 * Every foreground/background combination the interface uses (classes in src/app and src/components,
 * component styles in globals.css). Add a row when a component puts a token on a new background.
 */
export const PAIRS: readonly Pair[] = [
  // Dark chrome: headers, navigation, locale notice, co-brand lockup on dark.
  {
    fg: 'on-ink',
    bg: 'ink-900',
    kind: 'text',
    where: 'header text, product name, current tab, pressed language',
  },
  { fg: 'on-ink-soft', bg: 'ink-900', kind: 'text', where: 'navigation links' },
  { fg: 'on-ink-muted', bg: 'ink-900', kind: 'text', where: 'tagline, "Powered by" on dark' },
  { fg: 'on-ink', bg: 'ink-800', kind: 'text', where: 'navigation link on hover' },
  { fg: 'on-ink-soft', bg: 'ink-800', kind: 'text', where: 'locale notice' },
  { fg: 'ink-600', bg: 'ink-900', kind: 'ui', where: 'language and account buttons, border' },
  { fg: 'on-ink-muted', bg: 'ink-900', kind: 'ui', where: 'language and account buttons, border on hover' },
  { fg: 'amber', bg: 'ink-900', kind: 'ui', where: 'current navigation item underline, focus ring on dark' },
  { fg: 'amber', bg: 'ink-950', kind: 'ui', where: 'focus ring on the darkest surface' },
  // Accent.
  { fg: 'on-amber', bg: 'amber', kind: 'text', where: 'demo banner, skip link, product tile letter' },
  { fg: 'text', bg: '#fff8e8', kind: 'text', where: 'demo accounts card' },
  { fg: 'muted', bg: '#fff8e8', kind: 'text', where: 'demo accounts card, intro' },
  // Light surfaces.
  { fg: 'text', bg: 'canvas', kind: 'text', where: 'page text' },
  { fg: 'text', bg: 'surface', kind: 'text', where: 'cards, inputs, menus' },
  { fg: 'text-2', bg: 'canvas', kind: 'text', where: 'info notice' },
  { fg: 'text-2', bg: 'surface', kind: 'text', where: 'secondary text in cards' },
  { fg: 'muted', bg: 'canvas', kind: 'text', where: 'hints and captions on the page, "Powered by" on light' },
  { fg: 'muted', bg: 'surface', kind: 'text', where: 'hints, table headers' },
  { fg: 'action', bg: 'surface', kind: 'text', where: 'links and ghost buttons in cards' },
  { fg: 'action', bg: 'canvas', kind: 'text', where: 'links on the page' },
  { fg: 'action', bg: 'line-soft', kind: 'text', where: 'ghost button on hover' },
  { fg: 'action-hi', bg: 'surface', kind: 'text', where: 'link on hover' },
  { fg: 'surface', bg: 'action', kind: 'text', where: 'primary button' },
  { fg: 'surface', bg: 'action-hi', kind: 'text', where: 'primary button on hover' },
  // States: always with a text label.
  { fg: 'ok', bg: 'ok-bg', kind: 'text', where: 'ok badge and notice' },
  { fg: 'ok', bg: 'surface', kind: 'text', where: '"Copied" status' },
  { fg: 'warn', bg: 'warn-bg', kind: 'text', where: 'warning badge and notice' },
  { fg: 'bad', bg: 'bad-bg', kind: 'text', where: 'error badge and notice, danger button on hover' },
  { fg: 'bad', bg: 'surface', kind: 'text', where: 'field error, danger button' },
  { fg: 'neutral', bg: 'neutral-bg', kind: 'text', where: 'neutral badge' },
  // Boundaries on light surfaces.
  { fg: 'field', bg: 'surface', kind: 'ui', where: 'input and secondary button border' },
  { fg: 'ink-900', bg: 'surface', kind: 'ui', where: 'checkbox, secondary button and tab border on hover' },
  { fg: 'bad', bg: 'surface', kind: 'ui', where: 'invalid input border' },
  // Focus ring (globals.css :focus-visible): amber outside, navy inside; one of them must reach 3:1.
  { fg: 'ink-900', bg: 'surface', kind: 'ui', where: 'focus ring, inner navy ring on cards' },
  { fg: 'ink-900', bg: 'canvas', kind: 'ui', where: 'focus ring, inner navy ring on the page' },
  { fg: 'ink-900', bg: 'amber', kind: 'ui', where: 'focus ring, inner navy ring on the demo banner' },
];

export interface Measured extends Pair {
  fgHex: string;
  bgHex: string;
  ratio: number;
  minimum: number;
}

export function measure(tokens = readColorTokens(), pairs: readonly Pair[] = PAIRS): Measured[] {
  const resolve = (value: string): string => {
    const hex = value.startsWith('#') ? value : tokens[value];
    if (!hex) throw new Error(`Unknown colour token: ${value}`);
    return hex.toLowerCase();
  };
  return pairs.map((pair) => {
    const fgHex = resolve(pair.fg);
    const bgHex = resolve(pair.bg);
    return { ...pair, fgHex, bgHex, ratio: contrast(fgHex, bgHex), minimum: MINIMUM[pair.kind] };
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  const rows = measure();
  const pad = (s: string, n: number) => s.padEnd(n);
  process.stdout.write(
    `${pad('foreground', 26)}${pad('background', 22)}${pad('kind', 6)}${pad('ratio', 9)}${pad('min', 5)}ok  where\n`,
  );
  for (const r of rows) {
    process.stdout.write(
      `${pad(`${r.fg} ${r.fgHex}`, 26)}${pad(`${r.bg} ${r.bgHex}`, 22)}${pad(r.kind, 6)}${pad(r.ratio.toFixed(2), 9)}${pad(String(r.minimum), 5)}${r.ratio >= r.minimum ? 'yes' : 'NO '} ${r.where}\n`,
    );
  }
  const failing = rows.filter((r) => r.ratio < r.minimum).length;
  process.stdout.write(`\n${rows.length} pairs, ${failing} below the minimum\n`);
}
