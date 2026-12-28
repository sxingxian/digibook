import { describe, expect, it } from 'vitest';
import { contrast, FAINT, mix, parseHex, roomFromHue, roomFromPixels, type Room } from '../src/lib/cover-color';
import { passage } from '../src/lib/place';

const solid = (...c: number[][]) => c.flatMap((x) => [...x, 255]);
const readable = ([dg, di, lg, li]: Room) =>
  [[dg, di], [lg, li]].every(([g, i]) => contrast(mix(parseHex(i!), parseHex(g!), FAINT), parseHex(g!)) >= 4.5);

describe('colours from the cover', () => {
  it('keeps every text readable, whatever the cover', () => {
    const steps = [0, 51, 102, 153, 204, 255];
    for (const r of steps) for (const g of steps) for (const b of steps) expect(readable(roomFromPixels(solid([r, g, b]))), `${r},${g},${b}`).toBe(true);
    for (let h = 0; h < 360; h += 10) expect(readable(roomFromHue(h)), `hue ${h}`).toBe(true);
    expect(readable(roomFromPixels([]))).toBe(true);
  });
  it('takes the strongest hue, not the paper around it', () => {
    const [dark] = roomFromPixels(solid(...Array(8).fill([250, 248, 240]), [20, 90, 200], [25, 95, 210]));
    const [r, , b] = parseHex(dark);
    expect(b).toBeGreaterThan(r + 0.1);
  });
});

describe('the line you left', () => {
  it('gives the sentence before the page and the first ones on it', () => {
    expect(passage(['One was here. Two was here.'], ['Three starts the page and is long enough to stand on its own without the sentence after it, truly.', 'Four.'], false)).toEqual({
      was: 'Two was here.',
      next: 'Three starts the page and is long enough to stand on its own without the sentence after it, truly.',
    });
  });
  it('counts a sentence that crosses the page break as read', () => {
    expect(passage(['It was late. The lamp had '], ['gone out. Nobody noticed.'], true)).toEqual({ was: 'The lamp had gone out.', next: 'Nobody noticed.' });
  });
  it('starts a book, and shortens long sentences', () => {
    expect(passage([], ['Call me Ishmael.'], false)).toEqual({ was: undefined, next: 'Call me Ishmael.' });
    const { was, next } = passage(['word '.repeat(200)], ['word '.repeat(200)], false);
    expect(was!.length).toBeLessThan(175);
    expect(next!.length).toBeLessThan(265);
  });
});
