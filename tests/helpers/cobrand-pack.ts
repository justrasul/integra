import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { crc32, deflateSync } from 'node:zlib';

// Fictional co-brand packs for tests and the end-to-end servers. Never a real brand (CLAUDE.md
// rule 6): the name is "Example Holding" and the logos are tiny PNG files generated here.

export const EXAMPLE_BRAND = 'Example Holding';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

/** A valid RGBA PNG of one colour. */
export function makePng(width: number, height: number, rgba: readonly number[] = [10, 33, 79, 255]): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 6; // colour type: RGBA
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 4).fill(Buffer.from(rgba))]);
  const pixels = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([
    PNG_SIGNATURE,
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Navy logo for light surfaces (40×10) and white logo for dark surfaces (120×30). */
export const EXAMPLE_NAVY_PNG = makePng(40, 10);
export const EXAMPLE_WHITE_PNG = makePng(120, 30, [255, 255, 255, 255]);

/** cobrand.json of the fictional pack. */
export const EXAMPLE_PACK_JSON = {
  name: EXAMPLE_BRAND,
  logo: { onLight: 'example-navy.png', onDark: 'example-white.png' },
  prototype: { ignored: true },
} as const;

export interface Pack {
  dir: string;
  remove(): void;
}

/** Writes cobrand.json (a string is written as is) and the given files into a fresh directory. */
export function writePack(json: unknown, files: Record<string, Buffer | string> = {}): Pack {
  const root = mkdtempSync(path.join(tmpdir(), 'tema-cobrand-'));
  const dir = path.join(root, 'pack');
  mkdirSync(dir);
  if (json !== undefined) {
    writeFileSync(path.join(dir, 'cobrand.json'), typeof json === 'string' ? json : JSON.stringify(json));
  }
  for (const [name, content] of Object.entries(files)) writeFileSync(path.join(dir, name), content);
  return { dir, remove: () => rmSync(root, { recursive: true, force: true }) };
}

/** A complete fictional pack: a navy PNG for light surfaces, a white PNG for dark ones. */
export function examplePack(): Pack {
  return writePack(EXAMPLE_PACK_JSON, {
    'example-navy.png': EXAMPLE_NAVY_PNG,
    'example-white.png': EXAMPLE_WHITE_PNG,
  });
}
