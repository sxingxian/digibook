import { describe, expect, it } from 'vitest';
import { clampZoom, placePanel, settleZoom, stepZoom } from '../src/lib/zoom';

describe('PDF zoom', () => {
  it('stops at fit width when the whole page already shows, as on a phone', () => {
    expect(clampZoom(0.4, 1.2)).toBe(1);
    expect(clampZoom(9, 1.2)).toBe(5);
  });
  it('zooms out to the whole page when it is taller than the screen', () => {
    expect(clampZoom(0.2, 0.6)).toBe(0.6);
    expect(clampZoom(0.8, 0.6)).toBe(0.8);
  });
  it('settles on fit width when close to it', () => {
    expect(settleZoom(1.04)).toBe(1);
    expect(settleZoom(1.1)).toBe(1.1);
  });
  it('steps up and down from any zoom, and stays put at the ends', () => {
    expect(stepZoom(1, 1)).toBe(1.25);
    expect(stepZoom(1.37, -1)).toBe(1.25);
    expect(stepZoom(5, 1)).toBe(5);
  });
});

describe('panel zoom', () => {
  // A 300 x 200 panel in the corner of a 700 x 1000 page, on a 400 x 600 screen.
  const place = (z: number, x = 0, y = 0) => placePanel(z, { x, y }, { w: 400, h: 600 }, { w: 300, h: 200 }, { w: 700, h: 1000 }, { x: 40, y: 50 }, 0.5);
  it('centres the panel at 1, and on a side where it is smaller than the screen', () => {
    expect(place(1, 90, 90)).toEqual({ x: 50, y: 200 });
    expect(place(2, -100, 77)).toEqual({ x: -100, y: 100 });
  });
  it("keeps a zoomed panel's edges at or past the screen's", () => {
    expect(place(4, 50, -900)).toEqual({ x: 0, y: -200 });
    expect(place(4, -5000, 0)).toEqual({ x: -800, y: 0 });
  });
  it('ends on the whole page, centred, when zoomed all the way out', () => {
    expect(place(0.5)).toEqual({ x: 25 + 20, y: 50 + 25 });
    expect(place(0.999).x).toBeCloseTo(50, 0);
  });
});
