import { describe, expect, it } from 'vitest';
import { clampZoom, settleZoom, stepZoom } from '../src/lib/zoom';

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
