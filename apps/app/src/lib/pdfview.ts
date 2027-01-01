import type { PdfDoc } from './pdf';

export type PdfPage = Awaited<ReturnType<PdfDoc['getPage']>>;
/** A part of a page, as fractions of its width and height. */
export interface Area {
  x: number;
  y: number;
  w: number;
  h: number;
}
export const WHOLE: Area = { x: 0, y: 0, w: 1, h: 1 };

/** The page's viewport at a scale, moved so that `crop` starts at the canvas's corner, and the size that canvas needs. */
export function cropped(p: PdfPage, scale: number, crop: Area) {
  const base = p.getViewport({ scale: 1 });
  const w = base.width * scale;
  const h = base.height * scale;
  return { viewport: p.getViewport({ scale, offsetX: -crop.x * w, offsetY: -crop.y * h }), width: w * crop.w, height: h * crop.h };
}

// ===== Highlights: where they are kept as "page#x,y,w,h;…", each line of text a box in thousandths of the page. =====

const MAX_LINES = 80; // The server takes 2000 characters.
const num = (n: number) => String(Math.round(n * 10000) / 10);

export const placeOfMark = (page: number, boxes: Area[]) => `${page}#${boxes.slice(0, MAX_LINES).map((b) => [b.x, b.y, b.w, b.h].map(num).join(',')).join(';')}`;
/** The page of a bookmark ("12") or a highlight ("12#…"). */
export const pageOf = (locator: string) => parseInt(locator, 10) || 1;
export function boxesOf(locator: string): Area[] {
  const at = locator.indexOf('#');
  if (at < 0) return [];
  return locator
    .slice(at + 1)
    .split(';')
    .map((s) => s.split(',').map((n) => Number(n) / 1000))
    .filter((n) => n.length === 4 && n.every((x) => Number.isFinite(x) && x >= 0 && x <= 1.001))
    .map(([x, y, w, h]) => ({ x: x!, y: y!, w: w!, h: h! }));
}

/** A selection covers many small pieces of text. Those on one line become one box. */
export function lines(pieces: Area[]): Area[] {
  const out: Area[] = [];
  for (const p of pieces) {
    if (p.w <= 0 || p.h <= 0) continue;
    const last = out.at(-1);
    const shared = last ? Math.min(last.y + last.h, p.y + p.h) - Math.max(last.y, p.y) : 0;
    // The same line: they overlap in height, and follow each other closely (a far gap is another column).
    if (last && shared > 0.5 * Math.min(last.h, p.h) && p.x < last.x + last.w + 0.04 && p.x + p.w > last.x - 0.04) {
      const x = Math.min(last.x, p.x);
      const y = Math.min(last.y, p.y);
      Object.assign(last, { x, y, w: Math.max(last.x + last.w, p.x + p.w) - x, h: Math.max(last.y + last.h, p.y + p.h) - y });
    } else out.push({ ...p });
  }
  return out;
}

// ===== Margins =====

const PAD = 0.018;

/** The part of a small picture of the page that isn't background. null: an empty page. */
export function contentBox(px: Uint8ClampedArray, w: number, h: number): Area | null {
  const rows = new Uint16Array(h);
  const cols = new Uint16Array(w);
  const [r, g, b] = [px[0]!, px[1]!, px[2]!];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = 4 * (y * w + x);
      if (Math.abs(px[i]! - r) + Math.abs(px[i + 1]! - g) + Math.abs(px[i + 2]! - b) < 60) continue;
      rows[y]!++;
      cols[x]!++;
    }
  }
  const x0 = cols.findIndex((n) => n > 0);
  const y0 = rows.findIndex((n) => n > 0);
  if (x0 < 0) return null;
  const x1 = cols.findLastIndex((n) => n > 0) + 1;
  const y1 = rows.findLastIndex((n) => n > 0) + 1;
  const x = Math.max(0, x0 / w - PAD);
  const y = Math.max(0, y0 / h - PAD);
  return { x, y, w: Math.min(1, x1 / w + PAD) - x, h: Math.min(1, y1 / h + PAD) - y };
}

const union = (a: Area, b: Area): Area => {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
};

/**
 * The area to show of each page. The same for most pages, so turning doesn't make the text jump: what a sample of pages
 * needs, and more only where a page has something outside it. So nothing on a page is ever cut off.
 */
export class Crops {
  private own = new Map<number, Promise<Area | null>>();
  private common: Promise<Area | null> | null = null;
  constructor(
    private pdf: PdfDoc,
    private fixed?: Area,
  ) {}
  private measure(n: number): Promise<Area | null> {
    let p = this.own.get(n);
    if (!p) this.own.set(n, (p = this.look(n).catch(() => WHOLE)));
    return p;
  }
  private async look(n: number) {
    const page = await this.pdf.getPage(n);
    const { viewport, width, height } = cropped(page, 240 / page.getViewport({ scale: 1 }).width, WHOLE);
    const c = document.createElement('canvas');
    c.width = Math.round(width);
    c.height = Math.round(height);
    await page.render({ canvas: c, viewport }).promise;
    const box = contentBox(c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data, c.width, c.height);
    c.width = c.height = 0;
    return box;
  }
  async get(n: number): Promise<Area> {
    if (this.fixed) return this.fixed;
    const total = this.pdf.numPages;
    this.common ??= (async () => {
      const some = [...new Set([0.2, 0.35, 0.5, 0.65, 0.8].map((f) => Math.min(total, Math.max(1, Math.round(f * total)))))];
      let all: Area | null = null;
      for (const s of some) {
        const a = await this.measure(s);
        if (a) all = all ? union(all, a) : a;
      }
      return all;
    })();
    const [common, own] = [await this.common, await this.measure(n)];
    return common && own ? union(common, own) : (common ?? own ?? WHOLE);
  }
}

// ===== Two pages side by side: the first page alone, as in a printed book. =====

export const spreadOf = (n: number, total: number): number[] => (n <= 1 ? [1] : [n - (n % 2), n - (n % 2) + 1].filter((x) => x <= total));
export function stepSpread(n: number, dir: 1 | -1, total: number): number {
  const s = spreadOf(n, total);
  return Math.min(total, Math.max(1, dir > 0 ? s.at(-1)! + 1 : s[0]! - 1));
}
