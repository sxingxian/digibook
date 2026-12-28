/** The geometry and light of a page turning like paper. The reader app and the landing page draw the same curl. */
export type Point = [number, number];

/** The sheet of paper inside the turning element, and where the picture on it starts. */
export interface Paper {
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
  /** What shows through faintly on the back, placed at `imgY` above the visible part when the page is scrolled. */
  img?: HTMLCanvasElement;
  imgY?: number;
  imgH?: number;
  filter?: string;
}

/**
 * The fold, for a sheet bound on its left edge. `p` runs from 0 (flat) to 1 (turned); `y0` is the height of the corner
 * that is pulled and `y` where it is now. The fold is the line halfway between the two, and paper beyond it is mirrored over it.
 */
export function fold(w: number, h: number, p: number, y0: number, y: number) {
  let fx = w - 2 * w * p;
  let fy = y;
  // Paper does not stretch: the pulled corner stays within reach of both ends of the bound edge.
  for (const [cy, reach] of [[h - y0, Math.hypot(w, h)], [y0, w]] as const) {
    const d = Math.hypot(fx, fy - cy);
    if (d > reach) [fx, fy] = [(fx * reach) / d, cy + ((fy - cy) * reach) / d];
  }
  const d = Math.hypot(w - fx, y0 - fy);
  const sheet: Point[] = [[0, 0], [w, 0], [w, h], [0, h]];
  if (d < 0.5) return { kept: sheet, cut: [] as Point[], flap: [] as Point[], mid: [w, y0] as Point, n: [1, 0] as Point, depth: 0 };
  const n: Point = [(w - fx) / d, (y0 - fy) / d];
  const mid: Point = [(w + fx) / 2, (y0 + fy) / 2];
  const over = ([x, y]: Point) => (x - mid[0]) * n[0] + (y - mid[1]) * n[1];
  const side = (s: 1 | -1) =>
    sheet.flatMap((a, i) => {
      const b = sheet[(i + 1) % 4]!;
      const [da, db] = [over(a) * s, over(b) * s];
      const out: Point[] = da >= 0 ? [a] : [];
      if (da * db < 0) out.push([a[0] + ((b[0] - a[0]) * da) / (da - db), a[1] + ((b[1] - a[1]) * da) / (da - db)]);
      return out;
    });
  const cut = side(1);
  const flap = cut.map((q): Point => [q[0] - 2 * over(q) * n[0], q[1] - 2 * over(q) * n[1]]);
  return { kept: side(-1), cut, flap, mid, n, depth: Math.max(0, ...cut.map(over)) };
}

/** Draws the part of the sheet that is folded over, bent and lit like paper, and the shadow it throws on the page below. */
export function drawCurl(g: CanvasRenderingContext2D, f: ReturnType<typeof fold>, s: Paper, mirrored: boolean, width: number, dpr: number) {
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, g.canvas.width, g.canvas.height);
  if (f.flap.length < 3) return;
  g.scale(dpr, dpr);
  if (mirrored) g.transform(-1, 0, 0, 1, width, 0);
  g.translate(s.x, s.y);
  const path = (pts: Point[]) => {
    g.beginPath();
    pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.closePath();
  };
  /** Shades across the fold, `len` away from it. */
  const shade = (len: number, stops: [number, string][]) => {
    const l = g.createLinearGradient(f.mid[0], f.mid[1], f.mid[0] + f.n[0] * len, f.mid[1] + f.n[1] * len);
    for (const [at, c] of stops) l.addColorStop(at, c);
    g.fillStyle = l;
    g.fill();
  };
  path(f.cut);
  shade(Math.min(90, f.depth * 0.9) || 1, [[0, 'rgba(0,0,0,.42)'], [0.35, 'rgba(0,0,0,.16)'], [1, 'rgba(0,0,0,0)']]);

  g.save();
  g.shadowColor = `rgba(0,0,0,${Math.min(0.45, f.depth / 200)})`;
  g.shadowBlur = 26 * dpr;
  g.fillStyle = s.color;
  path(f.flap);
  g.fill();
  g.restore();

  g.save();
  path(f.flap);
  g.clip();
  if (s.img?.width) {
    const [nx, ny] = f.n;
    const k = 2 * (f.mid[0] * nx + f.mid[1] * ny);
    g.save();
    g.transform(1 - 2 * nx * nx, -2 * nx * ny, -2 * nx * ny, 1 - 2 * ny * ny, k * nx, k * ny);
    g.globalAlpha = 0.16;
    if (s.filter && s.filter !== 'none') g.filter = s.filter;
    g.drawImage(s.img, 0, s.imgY ?? 0, s.w, s.imgH ?? s.h);
    g.restore();
  }
  path(f.flap);
  // Round where it bends, a sheen on top of the bend, then flat, and a little darker at the loose edge.
  const bend = Math.min(1, 150 / f.depth);
  shade(-f.depth, [
    [0, 'rgba(0,0,0,.34)'],
    [0.14 * bend, 'rgba(0,0,0,.12)'],
    [0.34 * bend, 'rgba(255,255,255,.2)'],
    [0.62 * bend, 'rgba(0,0,0,.05)'],
    [bend * 0.98, 'rgba(0,0,0,.02)'],
    [1, 'rgba(0,0,0,.1)'],
  ]);
  g.restore();
}
