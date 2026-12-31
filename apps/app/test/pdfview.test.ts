import { describe, expect, it } from 'vitest';
import { boxesOf, contentBox, lines, pageOf, placeOfMark, spreadOf, stepSpread } from '../src/lib/pdfview';

describe('PDF highlights', () => {
  it('keeps a highlight as page and boxes, next to plain page bookmarks', () => {
    const at = placeOfMark(12, [{ x: 0.1, y: 0.25, w: 0.5, h: 0.0213 }]);
    expect(at).toBe('12#100,250,500,21.3');
    expect(pageOf(at)).toBe(12);
    expect(pageOf('7')).toBe(7);
    expect(boxesOf(at)).toEqual([{ x: 0.1, y: 0.25, w: 0.5, h: 0.0213 }]);
    expect(boxesOf('7')).toEqual([]);
    expect(boxesOf('7#a,b,c,d;5000,0,1,1')).toEqual([]);
  });
  it('fits the longest selection in what the server takes', () => {
    const many = Array.from({ length: 300 }, () => ({ x: 0.1234, y: 0.5678, w: 0.4321, h: 0.0123 }));
    expect(placeOfMark(9999, many).length).toBeLessThanOrEqual(2000);
  });
  it('joins pieces on a line, but not lines or columns', () => {
    const p = (x: number, y: number, w = 0.1) => ({ x, y, w, h: 0.02 });
    expect(lines([p(0.1, 0.1), p(0.21, 0.101), p(0.1, 0.13), p(0.6, 0.13)])).toHaveLength(3);
  });
});

describe('PDF pages', () => {
  it('finds the text and ignores the margins', () => {
    const [w, h] = [100, 100];
    const px = new Uint8ClampedArray(4 * w * h).fill(255);
    expect(contentBox(px, w, h)).toBeNull();
    for (let y = 20; y < 60; y++) for (let x = 30; x < 80; x++) px.fill(0, 4 * (y * w + x), 4 * (y * w + x) + 3);
    const b = contentBox(px, w, h)!;
    expect([b.x, b.y, b.x + b.w, b.y + b.h].map((n) => Math.round(n * 100))).toEqual([28, 18, 82, 62]);
  });
  it('pairs pages like a printed book', () => {
    expect([1, 2, 3, 6].map((n) => spreadOf(n, 6))).toEqual([[1], [2, 3], [2, 3], [6]]);
    expect([stepSpread(1, 1, 6), stepSpread(2, 1, 6), stepSpread(3, -1, 6), stepSpread(6, 1, 6), stepSpread(4, -1, 6)]).toEqual([2, 4, 1, 6, 3]);
  });
});
