/**
 * Finds the panels of a comic page from its pixels, by cutting along the gutters (the plain strips between panels),
 * first into rows, then each row into columns, a few levels deep. Works for white, black or coloured gutters: the
 * gutter colour is taken from the page border. Returns panels in reading order (rows top to bottom, then left to
 * right, or right to left for manga), as fractions of the page. Fewer than two panels means "not a comic page".
 */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The size pages are shrunk to before looking for panels: plenty to see gutters, fast on a phone. */
export const PANEL_SAMPLE = 360;

export function findPanels(img: { data: Uint8ClampedArray; width: number; height: number }, rtl = false): Rect[] {
  const { data, width: W, height: H } = img;
  if (W < 32 || H < 32) return [];
  const bg = borderColour(data, W, H);
  // ink[i] = 1 where the pixel clearly differs from the gutter colour.
  const ink = new Uint8Array(W * H);
  for (let i = 0, p = 0; i < ink.length; i++, p += 4) {
    const d = Math.abs(data[p]! - bg[0]) + Math.abs(data[p + 1]! - bg[1]) + Math.abs(data[p + 2]! - bg[2]);
    ink[i] = d > 60 ? 1 : 0;
  }
  const minGutter = Math.max(2, Math.round(Math.min(W, H) * 0.008));
  const out: Rect[] = [];

  const cut = (x0: number, y0: number, x1: number, y1: number, horizontal: boolean, depth: number, triedOther: boolean): void => {
    // Trim plain margins first.
    [x0, y0, x1, y1] = trim(ink, W, x0, y0, x1, y1);
    if (x1 - x0 < 8 || y1 - y0 < 8) return;
    const len = horizontal ? y1 - y0 : x1 - x0;
    const across = horizontal ? x1 - x0 : y1 - y0;
    // A line counts as gutter when almost none of it is ink (allows a little noise and speech-bubble tails).
    const limit = Math.max(1, Math.floor(across * 0.01));
    const blank: boolean[] = [];
    for (let i = 0; i < len; i++) {
      let n = 0;
      if (horizontal) for (let x = x0, r = (y0 + i) * W; x < x1 && n <= limit; x++) n += ink[r + x]!;
      else for (let y = y0, c = x0 + i; y < y1 && n <= limit; y++) n += ink[y * W + c]!;
      blank.push(n <= limit);
    }
    // Content pieces, split only at blank runs wide enough to be gutters.
    const pieces: [number, number][] = [];
    let start = -1;
    let gap = 0;
    for (let i = 0; i <= len; i++) {
      if (i < len && !blank[i]) {
        if (start < 0) start = i;
        else if (gap >= minGutter) {
          pieces.push([start, i - gap]);
          start = i;
        }
        gap = 0;
      } else if (start >= 0) gap++;
    }
    if (start >= 0) pieces.push([start, len - (gap - 1)]); // The loop's last step adds 1 to gap.
    const real = pieces.filter(([a, b]) => b - a >= 8);
    if (real.length <= 1) {
      // No gutter this way: try the other way once, otherwise this is a panel.
      if (!triedOther && depth < 6) return cut(x0, y0, x1, y1, !horizontal, depth + 1, true);
      out.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
      return;
    }
    const ordered = !horizontal && rtl ? [...real].reverse() : real;
    for (const [a, b] of ordered) {
      if (depth >= 6) out.push(horizontal ? { x: x0, y: y0 + a, w: x1 - x0, h: b - a } : { x: x0 + a, y: y0, w: b - a, h: y1 - y0 });
      else if (horizontal) cut(x0, y0 + a, x1, y0 + b, false, depth + 1, false);
      else cut(x0 + a, y0, x0 + b, y1, true, depth + 1, false);
    }
  };
  cut(0, 0, W, H, true, 0, false);

  const area = W * H;
  const panels = out.filter((r) => r.w * r.h >= area * 0.015 && r.w >= W * 0.08 && r.h >= H * 0.05);
  if (panels.length < 2) return [];
  // Comic panels are mostly picture: a page of text paragraphs is not a comic page.
  const covered = panels.reduce((s, r) => s + r.w * r.h, 0) / area;
  const density = panels.reduce((s, r) => s + inkIn(ink, W, r), 0) / panels.reduce((s, r) => s + r.w * r.h, 0);
  if (covered < 0.45 || density < 0.3) return [];
  return panels.map((r) => ({ x: r.x / W, y: r.y / H, w: r.w / W, h: r.h / H }));
}

function borderColour(d: Uint8ClampedArray, W: number, H: number): [number, number, number] {
  const r: number[] = [];
  const g: number[] = [];
  const b: number[] = [];
  const add = (x: number, y: number) => {
    const p = (y * W + x) * 4;
    r.push(d[p]!);
    g.push(d[p + 1]!);
    b.push(d[p + 2]!);
  };
  for (let x = 0; x < W; x += 2) (add(x, 0), add(x, H - 1));
  for (let y = 0; y < H; y += 2) (add(0, y), add(W - 1, y));
  const mid = (a: number[]) => a.sort((m, n) => m - n)[a.length >> 1]!;
  return [mid(r), mid(g), mid(b)];
}

function trim(ink: Uint8Array, W: number, x0: number, y0: number, x1: number, y1: number): [number, number, number, number] {
  const rowHas = (y: number) => {
    for (let x = x0; x < x1; x++) if (ink[y * W + x]) return true;
    return false;
  };
  const colHas = (x: number) => {
    for (let y = y0; y < y1; y++) if (ink[y * W + x]) return true;
    return false;
  };
  while (y0 < y1 && !rowHas(y0)) y0++;
  while (y1 > y0 && !rowHas(y1 - 1)) y1--;
  while (x0 < x1 && !colHas(x0)) x0++;
  while (x1 > x0 && !colHas(x1 - 1)) x1--;
  return [x0, y0, x1, y1];
}

function inkIn(ink: Uint8Array, W: number, r: Rect): number {
  let n = 0;
  for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) n += ink[y * W + x]!;
  return n;
}

/** Shrinks an image (a canvas or a loaded <img>) and finds its panels. */
export function panelsOf(source: CanvasImageSource & { width: number; height: number }, rtl = false): Rect[] {
  const w = (source as HTMLImageElement).naturalWidth || source.width;
  const h = (source as HTMLImageElement).naturalHeight || source.height;
  if (!w || !h) return [];
  const scale = Math.min(1, PANEL_SAMPLE / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * scale));
  c.height = Math.max(1, Math.round(h * scale));
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (!ctx) return [];
  try {
    ctx.drawImage(source, 0, 0, c.width, c.height);
    return findPanels(ctx.getImageData(0, 0, c.width, c.height), rtl);
  } catch {
    return []; // A picture we may not read (should not happen: books are same-origin blobs).
  }
}

/** The panel at a point (fractions of the page), if any. */
export function panelAt(panels: Rect[], x: number, y: number): number {
  return panels.findIndex((r) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h);
}
