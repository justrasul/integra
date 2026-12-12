import { describe, expect, it } from 'vitest';
import { contrast, measure, readColorTokens } from './helpers/contrast';

// Every foreground/background pair the interface uses meets WCAG 2.2 AA: 4.5:1 for text, 3:1 for
// large text and boundaries of controls (tests/helpers/contrast.ts lists the pairs).

describe('colour tokens', () => {
  it('computes WCAG contrast like the reference values', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrast('#ffffff', '#ffffff')).toBe(1);
    // The parent navy on white, as measured from the supplied logo (docs/research/brand-directions.md).
    expect(contrast('#0a214f', '#ffffff')).toBeCloseTo(15.63, 2);
  });

  it('uses the parent navy as the product ink and keeps amber as the accent', () => {
    const tokens = readColorTokens();
    expect(tokens['ink-900']).toBe('#0a214f');
    expect(tokens.amber).toBe('#f2b233');
  });

  it('meets the minimum contrast for every pair the interface uses', () => {
    const failing = measure()
      .filter((pair) => pair.ratio < pair.minimum)
      .map((pair) => `${pair.fg} on ${pair.bg}: ${pair.ratio.toFixed(2)} < ${pair.minimum} (${pair.where})`);
    expect(failing).toEqual([]);
  });
});
