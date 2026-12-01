/**
 * Checks a file before it is encrypted and uploaded: real EPUB or PDF (by content, not extension), safe zip limits,
 * and no DRM we can't open. Readers get a plain reason when a file is refused. Then reads the title, authors and cover.
 * Files only ever open for their owner, in a reader that runs no book scripts, so these checks protect the reader from
 * broken or hostile files; the server only stores ciphertext.
 */
import { loadPdf } from './pdf';

export const MAX_BOOK_BYTES = 500_000_000;

export type Inspection =
  | { ok: true; format: 'epub' | 'pdf'; title: string; authors: string; language?: string; cover?: Blob }
  | { ok: false; reason: string };

const REASONS = {
  type: 'This is not an EPUB or PDF file.',
  size: 'Books can be up to 500 MB.',
  empty: 'This file is empty.',
  damaged: 'This file looks damaged, so it was not added.',
  zipBomb: 'This file unpacks to far more than its size, so it was not added.',
  adobe: 'This book is protected by Adobe DRM, which only Adobe-licensed apps can open. Get the DRM-free edition from your store.',
  apple: 'This book is protected by Apple Books DRM and only opens in Apple Books.',
  lcp: 'This book is protected with Readium LCP. LCP books will open in digibook with the Plus plan, coming soon.',
  otherDrm: "This book is encrypted with DRM digibook can't open. Get the DRM-free edition from your store.",
  pdfPassword: 'This PDF needs a password to open. Save a copy without the password and upload that.',
  unreadable: "We couldn't read this book. It may be damaged.",
} as const;

const no = (reason: string): Inspection => ({ ok: false, reason });

// Font obfuscation is not DRM: it only scrambles embedded fonts, and every reader undoes it.
const FONT_OBFUSCATION = new Set(['http://www.idpf.org/2008/embedding', 'http://ns.adobe.com/pdf/enc#RC']);

export async function inspectBook(file: File): Promise<Inspection> {
  if (file.size === 0) return no(REASONS.empty);
  if (file.size > MAX_BOOK_BYTES) return no(REASONS.size);
  const head = new Uint8Array(await file.slice(0, 1024).arrayBuffer());
  if (head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04) return inspectEpub(file);
  if (new TextDecoder('latin1').decode(head).includes('%PDF-')) return inspectPdf(file);
  if (/\.lcpl$/i.test(file.name)) return no(REASONS.lcp);
  return no(REASONS.type);
}

/** Zip index checks only: nothing is unpacked except two small text files. */
export async function checkEpubZip(file: Blob): Promise<string | null> {
  const { configure, ZipReader, BlobReader, TextWriter } = await import('foliate-js/vendor/zip.js');
  configure({ useWebWorkers: false });
  const zip = new ZipReader(new BlobReader(file));
  try {
    const entries = await zip.getEntries().catch(() => null);
    if (!entries?.length || entries.length > 10_000) return REASONS.damaged;
    const names = new Map(entries.map((e) => [e.filename, e]));
    let total = 0;
    for (const e of entries) {
      if (e.encrypted || e.filename.startsWith('/') || e.filename.includes('\\') || e.filename.split('/').includes('..')) return REASONS.damaged;
      total += e.uncompressedSize;
      if (e.uncompressedSize > 512 * 1024 * 1024 || (e.uncompressedSize > 10 * 1024 * 1024 && e.uncompressedSize > e.compressedSize * 200)) return REASONS.zipBomb;
    }
    if (total > 2 * 1024 * 1024 * 1024) return REASONS.zipBomb;

    if (names.has('META-INF/sinf.xml')) return REASONS.apple;
    if (names.has('META-INF/license.lcpl')) return REASONS.lcp;
    if (names.has('META-INF/rights.xml')) return REASONS.adobe;
    const encryption = names.get('META-INF/encryption.xml');
    if (encryption) {
      if (encryption.uncompressedSize > 2 * 1024 * 1024) return REASONS.damaged;
      const xml = await encryption.getData(new TextWriter());
      const algorithms = [...xml.matchAll(/EncryptionMethod[^>]*Algorithm\s*=\s*["']([^"']+)["']/g)].map((m) => m[1]!);
      if (algorithms.some((a) => !FONT_OBFUSCATION.has(a))) return xml.includes('adobe') ? REASONS.adobe : REASONS.otherDrm;
    }
    const mimetype = names.get('mimetype');
    if (!mimetype || mimetype.uncompressedSize > 100 || (await mimetype.getData(new TextWriter())).trim() !== 'application/epub+zip') return REASONS.type;
    if (!names.has('META-INF/container.xml')) return REASONS.damaged;
    return null;
  } finally {
    await zip.close().catch(() => {});
  }
}

const text = (v: FoliateText | undefined): string => (!v ? '' : typeof v === 'string' ? v : (v.en ?? Object.values(v)[0] ?? ''));
function authorsOf(a: NonNullable<FoliateBook['metadata']>['author']): string {
  const list = Array.isArray(a) ? a : a ? [a] : [];
  return list
    .map((x) => (typeof x === 'object' && x && 'name' in x ? text(x.name as FoliateText) : text(x as FoliateText)))
    .filter(Boolean)
    .join(', ');
}

const baseName = (name: string) => name.replace(/\.(epub|pdf)$/i, '').replace(/[_]+/g, ' ').trim() || 'Untitled';

async function inspectEpub(file: File): Promise<Inspection> {
  const problem = await checkEpubZip(file);
  if (problem) return no(problem);
  try {
    const { makeBook } = await import('foliate-js/view.js');
    const book = await makeBook(file);
    const m = book.metadata ?? {};
    const cover = await book.getCover?.().catch(() => null);
    const language = Array.isArray(m.language) ? m.language[0] : m.language;
    return {
      ok: true,
      format: 'epub',
      title: text(m.title).trim().slice(0, 500) || baseName(file.name),
      authors: authorsOf(m.author).slice(0, 500),
      language: language?.slice(0, 35),
      cover: cover ? await shrinkCover(cover) : undefined,
    };
  } catch {
    return no(REASONS.unreadable);
  }
}

async function inspectPdf(file: File): Promise<Inspection> {
  const data = await file.arrayBuffer();
  // Adobe's PDF DRM names its security handler in the encryption dictionary, usually near the end of the file.
  const look = (from: number, to: number) => new TextDecoder('latin1').decode(new Uint8Array(data, from, Math.max(0, to - from)));
  const tail = look(Math.max(0, data.byteLength - 1024 * 1024), data.byteLength) + look(0, Math.min(data.byteLength, 1024 * 1024));
  if (/\/(EBX_HANDLER|Adobe\.APS|FOPN_fo\w*)\b/.test(tail)) return no(REASONS.adobe);
  try {
    const pdf = await loadPdf(data);
    try {
      const meta = (await pdf.getMetadata().catch(() => null))?.info as { Title?: string; Author?: string } | undefined;
      const page = await pdf.getPage(1);
      const viewport = page.getViewport({ scale: 1 });
      const scale = 360 / viewport.width;
      const canvas = document.createElement('canvas');
      const vp = page.getViewport({ scale });
      canvas.width = Math.ceil(vp.width);
      canvas.height = Math.ceil(vp.height);
      await page.render({ canvas, viewport: vp }).promise;
      const cover = await canvasBlob(canvas);
      return {
        ok: true,
        format: 'pdf',
        title: meta?.Title?.trim().slice(0, 500) || baseName(file.name),
        authors: meta?.Author?.trim().slice(0, 500) ?? '',
        cover: cover ?? undefined,
      };
    } finally {
      await pdf.loadingTask.destroy();
    }
  } catch (err) {
    return no((err as { name?: string })?.name === 'PasswordException' ? REASONS.pdfPassword : REASONS.unreadable);
  }
}

async function canvasBlob(canvas: HTMLCanvasElement): Promise<Blob | null> {
  for (const [type, q] of [['image/webp', 0.8], ['image/jpeg', 0.75], ['image/jpeg', 0.5]] as const) {
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, type, q));
    if (blob && blob.type === type && blob.size <= 250 * 1024) return blob;
  }
  return null;
}

/** Covers are stored small (360 px wide), so the library loads fast. */
async function shrinkCover(blob: Blob): Promise<Blob | undefined> {
  try {
    const img = await createImageBitmap(blob);
    const scale = Math.min(1, 360 / img.width);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
    return (await canvasBlob(canvas)) ?? undefined;
  } catch {
    return undefined;
  }
}
