// Types for cobrand.mjs, so that TypeScript tests can import it.

export class PackError extends Error {}

export interface PackLogo {
  /** The image as a data URI. */
  src: string;
  /** Intrinsic size, read from the PNG header; null for other image types. */
  size: { w: number; h: number } | null;
}

export interface Brand {
  name: string;
  onLight: PackLogo;
  onDark: PackLogo;
  /** Upper-case #RRGGBB keys to upper-case #RRGGBB values. */
  remap: Record<string, string>;
  /** The brandbook HTML, or null when the pack names none. */
  book: string | null;
}

export function loadBrand(dirSetting: string | undefined, repoRoot: string): Brand | null;

export function recolour(text: string, remap: Readonly<Record<string, string>>): string;
