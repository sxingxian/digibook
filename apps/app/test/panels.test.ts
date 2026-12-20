import { describe, expect, it } from 'vitest';
import { findPanels, panelAt } from '../src/lib/panels';

/** A synthetic page: background colour, with filled boxes (panels) drawn in a noisy "art" colour. */
function page(W: number, H: number, boxes: [number, number, number, number][], bg = 255, art = 40) {
  const data = new Uint8ClampedArray(W * H * 4).fill(bg);
  for (const [x, y, w, h] of boxes)
    for (let j = y; j < y + h; j++)
      for (let i = x; i < x + w; i++) {
        const p = (j * W + i) * 4;
        const v = (i + j) % 7 === 0 ? bg : art; // some light pixels inside the art
        data[p] = data[p + 1] = data[p + 2] = v;
      }
  return { data, width: W, height: H };
}

describe('findPanels', () => {
  it('finds a classic grid in reading order', () => {
    // Row 1: two panels; row 2: one wide panel; row 3: three panels.
    const p = page(240, 360, [
      [10, 10, 105, 100], [125, 10, 105, 100],
      [10, 120, 220, 110],
      [10, 240, 70, 110], [85, 240, 70, 110], [160, 240, 70, 110],
    ]);
    const panels = findPanels(p);
    expect(panels).toHaveLength(6);
    expect(panels[0]!.x).toBeLessThan(panels[1]!.x);
    expect(panels[2]!.w).toBeGreaterThan(0.85);
    expect(panels[3]!.y).toBeGreaterThan(0.6);
    expect(panelAt(panels, 0.75, 0.15)).toBe(1);
  });

  it('reads right to left for manga', () => {
    const panels = findPanels(page(240, 200, [[10, 10, 105, 180], [125, 10, 105, 180]]), true);
    expect(panels[0]!.x).toBeGreaterThan(panels[1]!.x);
  });

  it('works with black gutters', () => {
    const panels = findPanels(page(240, 240, [[8, 8, 224, 110], [8, 124, 224, 108]], 0, 200));
    expect(panels).toHaveLength(2);
  });

  it('ignores a single full-page picture and pages of text', () => {
    expect(findPanels(page(200, 300, [[0, 0, 200, 300]]))).toEqual([]);
    // Text: thin dark lines with paragraph gaps, mostly white.
    const lines: [number, number, number, number][] = [];
    for (let y = 20; y < 280; y += 8) if (y % 64 !== 20) lines.push([20, y, 160, 3]);
    expect(findPanels(page(200, 300, lines))).toEqual([]);
  });
});
