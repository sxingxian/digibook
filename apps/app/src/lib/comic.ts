import type { ZipEntry } from 'foliate-js/vendor/zip.js';
import type { PdfDoc } from './pdf';
import { openZip, zipProblem } from './zipcheck';

export const PICTURE = /\.(jpe?g|png|gif|webp|avif|bmp)$/i;
const words = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

/** The pages of a comic: its pictures in the order a person would count them (2 before 10), without the Mac's hidden copies. */
export const comicPages = (entries: ZipEntry[]) =>
  entries
    .filter((e) => !e.directory && PICTURE.test(e.filename) && !/(^|\/)(__MACOSX\/|\.)/.test(e.filename))
    .sort((a, b) => words.compare(a.filename, b.filename));

export interface ComicInfo {
  title: string;
  authors: string;
  series: string;
  number: number | null;
  language: string;
  /** Manga: read from right to left. */
  rtl: boolean;
}

/** ComicInfo.xml, which most comic tools put in the file. Read with plain patterns: only short texts are wanted from it. */
export function readComicInfo(xml: string): ComicInfo {
  const of = (tag: string) => {
    const raw = new RegExp(`<${tag}>([^<]{1,1000})</${tag}>`).exec(xml)?.[1] ?? '';
    return raw.replace(/&(lt|gt|quot|apos|amp);/g, (_, n: string) => ({ lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' })[n]!).trim();
  };
  const number = parseFloat(of('Number'));
  const people = [...of('Writer').split(','), ...of('Penciller').split(',')].map((s) => s.trim()).filter(Boolean);
  return { title: of('Title'), authors: [...new Set(people)].join(', '), series: of('Series'), number: Number.isFinite(number) && number >= 0 ? number : null, language: of('LanguageISO'), rtl: of('Manga') === 'YesAndRightToLeft' };
}

/** How many pages' pictures are held unpacked: the one being read and those next to it. */
const HELD = 6;

/**
 * A comic with the same face as a PDF.js document, so the page reader (zoom, panels, two pages, scrolling, margins) works
 * on both. Pages are unpacked one by one, when asked for. A comic has no text, outline or links.
 */
export async function openComic(file: Blob): Promise<PdfDoc & { rtl: boolean }> {
  const zip = await openZip(file);
  if (zipProblem(zip.entries)) throw new Error('This comic could not be opened.');
  const pages = comicPages(zip.entries!);
  if (!pages.length) throw new Error('This comic has no pages.');
  const about = zip.entries!.find((e) => /(^|\/)ComicInfo\.xml$/i.test(e.filename) && e.uncompressedSize < 1024 * 1024);
  const rtl = about ? readComicInfo(await zip.text(about).catch(() => '')).rtl : false;

  const held = new Map<number, Promise<ImageBitmap>>();
  const picture = (n: number) => {
    const have = held.get(n);
    held.delete(n);
    const p = have ?? zip.blob(pages[n - 1]!).then((b) => createImageBitmap(b));
    held.set(n, p);
    if (held.size > HELD) {
      const [old, gone] = held.entries().next().value!;
      held.delete(old);
      void gone.then((b) => b.close(), () => {});
    }
    return p;
  };

  const doc = {
    rtl,
    comic: true,
    numPages: pages.length,
    async getPage(n: number) {
      const { width, height } = await picture(n);
      return {
        getViewport: ({ scale, offsetX = 0, offsetY = 0 }: { scale: number; offsetX?: number; offsetY?: number }) => ({ width: width * scale, height: height * scale, scale, offsetX, offsetY }),
        render({ canvas, viewport: v }: { canvas: HTMLCanvasElement; viewport: { width: number; height: number; offsetX: number; offsetY: number } }) {
          let stopped = false;
          const draw = async () => {
            const img = await picture(n);
            if (stopped) throw new Error('Cancelled');
            const c = canvas.getContext('2d')!;
            c.fillStyle = '#fff';
            c.fillRect(0, 0, canvas.width, canvas.height);
            c.imageSmoothingQuality = 'high';
            c.drawImage(img, v.offsetX, v.offsetY, v.width, v.height);
          };
          return { promise: draw(), cancel: () => void (stopped = true) };
        },
        getTextContent: async () => ({ items: [], styles: {} }),
      };
    },
    getOutline: async () => null,
    getDestination: async () => null,
    getPageIndex: async () => 0,
    loadingTask: {
      async destroy() {
        for (const p of held.values()) void p.then((b) => b.close(), () => {});
        held.clear();
        await zip.close();
      },
    },
  };
  return doc as unknown as PdfDoc & { rtl: boolean };
}
export const isComic = (d: PdfDoc | null) => Boolean(d && 'comic' in d);
export const isRtl = (d: PdfDoc | null) => Boolean(d && 'rtl' in d && d.rtl);
