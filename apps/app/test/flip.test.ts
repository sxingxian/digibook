import { expect, test, vi } from 'vitest';

vi.stubGlobal('document', { documentElement: {} });
vi.stubGlobal('matchMedia', () => ({ matches: false }));
const { fold } = await import('../src/lib/flip');

const area = (pts: [number, number][]) => Math.abs(pts.reduce((sum, [x, y], i) => sum + x * pts[(i + 1) % pts.length]![1] - pts[(i + 1) % pts.length]![0] * y, 0) / 2);

test('paper is never lost or stretched while it turns', () => {
  for (let p = 0.02; p < 1; p += 0.02)
    for (const [y0, y] of [[600, 500], [600, 600], [0, 150], [600, 900]] as const) {
      const f = fold(400, 600, p, y0, y);
      expect(area(f.kept) + area(f.cut)).toBeCloseTo(240000, 0);
      expect(area(f.flap)).toBeCloseTo(area(f.cut), 0);
      // The bound edge stays in the book.
      for (const [x] of f.cut) expect(x).toBeGreaterThanOrEqual(-0.01);
    }
});

test('flat at the start, gone at the end', () => {
  expect(fold(400, 600, 0, 600, 600).flap).toHaveLength(0);
  expect(area(fold(400, 600, 1, 600, 600).kept)).toBeCloseTo(0, 3);
});
