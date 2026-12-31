/**
 * Checks a file before it is encrypted and uploaded: a kind of book we open (by content, not extension), safe zip limits,
 * and no DRM we can't open. Readers get a plain reason when a file is refused. Then reads the title, authors and cover.
 * Files only ever open for their owner, in a reader that runs no book scripts, so these checks protect the reader from
 * broken or hostile files; the server only stores ciphertext.
 */
import { inspectAudio, isAudioFile, type AudioInfo } from './audio';
import { comicPages, readComicInfo } from './comic';
import { OPENS, type Format } from './formats';
import { loadPdf } from './pdf';
import { kindOf, toEpub, type DocKind } from './toepub';
import { unpackComic } from './unpack';
import { openZip, zipProblem } from './zipcheck';

export const MAX_BOOK_BYTES = 500_000_000;

export type Inspection =
  | { ok: true; audio?: AudioInfo; format: Format; title: string; authors: string; language?: string; series?: string; seriesIndex?: number; cover?: Blob; /** What to keep, when it isn't the file as given. */ file?: File }
  | { ok: false; reason: string };

const REASONS = {
  type: 'This is not a book file digibook opens. These work: ' + OPENS + '.',
  kindle: 'This book is protected by Kindle DRM and only opens in Kindle apps.',
  kfx: "This is Amazon's KFX format, which only Kindle apps open.",
  zipPassword: 'This file is locked with a password, so it was not added.',
  long: 'This text is too long for one book. Split it and add the parts.',
  oldWord: 'This is an old Word file (DOC). Save it as DOCX in Word and add that.',
  size: 'Books can be up to 500 MB.',
  empty: 'This file is empty.',
  damaged: 'This file looks damaged, so it was not added.',
  zipBomb: 'This file unpacks to far more than its size, so it was not added.',
  adobe: 'This book is protected by Adobe DRM, which only Adobe-licensed apps can open. Get the DRM-free edition from your store.',
  apple: 'This book is protected by Apple Books DRM and only opens in Apple Books.',
  lcp: "This book is protected with Readium LCP. digibook can't open those. Get the DRM-free edition from your store.",
  otherDrm: "This book is encrypted with DRM digibook can't open. Get the DRM-free edition from your store.",
  pdfPassword: 'This PDF needs a password to open. Save a copy without the password and upload that.',
  unreadable: "We couldn't read this book. It may be damaged.",
} as const;

const no = (reason: string): Inspection => ({ ok: false, reason });

// Font obfuscation is not DRM: it only scrambles embedded fonts, and every reader undoes it.
const FONT_OBFUSCATION = new Set(['http://www.idpf.org/2008/embedding', 'http://ns.adobe.com/pdf/enc#RC']);

/** Several files are the parts of one audiobook. */
export async function inspectParts(files: File[]): Promise<Inspection> {
  const r = await inspectAudio(files);
  return r.ok ? { ...r, cover: r.cover ? await shrinkCover(r.cover) : undefined } : no(r.reason);
}

export async function inspectBook(file: File): Promise<Inspection> {
  if (file.size === 0) return no(REASONS.empty);
  if (isAudioFile(file)) return inspectParts([file]);
  if (file.size > MAX_BOOK_BYTES) return no(REASONS.size);
  const head = new Uint8Array(await file.slice(0, 1024).arrayBuffer());
  if (head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04) return inspectZip(file);
  if (new TextDecoder('latin1').decode(head).includes('%PDF-')) return inspectPdf(file);
  if (new TextDecoder('latin1').decode(head.subarray(60, 68)) === 'BOOKMOBI') return inspectKindle(file);
  const start = new TextDecoder('latin1').decode(head);
  if (start.startsWith('Rar!') || start.startsWith('7z\xbc\xaf\x27\x1c') || start.slice(257, 262) === 'ustar') return inspectArchive(file);
  if (start.startsWith('CONT') || start.includes('DRMION')) return no(REASONS.kfx);
  if (/\.fb2$/i.test(file.name) || /<FictionBook[\s>]/.test(start.replace(/\0/g, ''))) return inspectFb2(file);
  if (/\.lcpl$/i.test(file.name)) return no(REASONS.lcp);
  if (/\.doc$/i.test(file.name)) return no(REASONS.oldWord);
  const kind = kindOf(file.name);
  return kind ? inspectDocument(file, kind) : no(REASONS.type);
}

/** A comic in RAR, 7-Zip or TAR: kept as CBZ, which every reader's browser can open page by page. */
async function inspectArchive(file: File): Promise<Inspection> {
  const got = await unpackComic(file, MAX_BOOK_BYTES);
  if (!got.ok) return no({ ...ZIP_REASONS, type: REASONS.type }[got.problem]);
  const comic = new File([got.zip], `${baseName(file.name)}.cbz`);
  if (comic.size > MAX_BOOK_BYTES) return no(REASONS.size);
  const result = await inspectZip(comic);
  return result.ok ? { ...result, file: comic } : result;
}

/** Word, Markdown, web pages and plain text: kept as EPUB. */
async function inspectDocument(file: File, kind: DocKind): Promise<Inspection> {
  const book = await toEpub(file, kind, baseName(file.name)).catch(() => 'damaged' as const);
  if (!(book instanceof File)) return no(REASONS[book]);
  const result = await inspectEpub(book);
  return result.ok ? { ...result, language: result.language === 'und' ? undefined : result.language, file: book } : result;
}

const ZIP_REASONS = { damaged: REASONS.damaged, password: REASONS.zipPassword, bomb: REASONS.zipBomb };

/** A zip is an EPUB, a comic, or a FictionBook that was zipped to save space. */
async function inspectZip(file: File): Promise<Inspection> {
  const zip = await openZip(file);
  try {
    const entries = zip.entries;
    if (entries?.some((e) => e.filename === 'word/document.xml')) return inspectDocument(file, 'docx');
    if (!entries || entries.some((e) => e.filename === 'mimetype' || e.filename.startsWith('META-INF/'))) return inspectEpub(file);
    const problem = zipProblem(entries);
    if (problem) return no(ZIP_REASONS[problem]);
    const fb2 = entries.filter((e) => /\.fb2$/i.test(e.filename));
    if (fb2.length === 1) {
      const inner = new File([await zip.blob(fb2[0]!)], fb2[0]!.filename.split('/').pop()!);
      const result = await inspectFb2(inner);
      return result.ok ? { ...result, file: inner } : result;
    }
    const pages = comicPages(entries);
    if (!pages.length) return no(REASONS.type);
    const about = entries.find((e) => /(^|\/)ComicInfo\.xml$/i.test(e.filename) && e.uncompressedSize < 1024 * 1024);
    const info = about ? readComicInfo(await zip.text(about)) : null;
    const cover = await shrinkCover(await zip.blob(pages[0]!));
    if (!cover) return no(REASONS.unreadable); // The first page isn't a picture this browser can show.
    const name = info?.series ? `${info.series}${info.number === null ? '' : ` ${info.number}`}` : baseName(file.name);
    return { ok: true, format: 'cbz', title: (info?.title || name).slice(0, 500), authors: info?.authors.slice(0, 500) ?? '', language: info?.language.slice(0, 35) || undefined, ...inSeries(info?.series, info?.number), cover };
  } catch {
    return no(REASONS.unreadable);
  } finally {
    await zip.close();
  }
}

function inSeries(name: string | null | undefined, index: number | null | undefined) {
  const series = name?.replace(/\s+/g, ' ').trim().slice(0, 200);
  if (!series) return {};
  return { series, seriesIndex: typeof index === 'number' && index >= 0 && index <= 100_000 ? index : undefined };
}

/** Zip index checks only: nothing is unpacked except two small text files. */
export async function checkEpubZip(file: Blob): Promise<string | null> {
  const zip = await openZip(file);
  try {
    const problem = zipProblem(zip.entries);
    if (problem) return ZIP_REASONS[problem];
    const names = new Map(zip.entries!.map((e) => [e.filename, e]));

    if (names.has('META-INF/sinf.xml')) return REASONS.apple;
    if (names.has('META-INF/license.lcpl')) return REASONS.lcp;
    if (names.has('META-INF/rights.xml')) return REASONS.adobe;
    const encryption = names.get('META-INF/encryption.xml');
    if (encryption) {
      if (encryption.uncompressedSize > 2 * 1024 * 1024) return REASONS.damaged;
      const xml = await zip.text(encryption);
      const algorithms = [...xml.matchAll(/EncryptionMethod[^>]*Algorithm\s*=\s*["']([^"']+)["']/g)].map((m) => m[1]!);
      if (algorithms.some((a) => !FONT_OBFUSCATION.has(a))) return xml.includes('adobe') ? REASONS.adobe : REASONS.otherDrm;
    }
    const mimetype = names.get('mimetype');
    if (!mimetype || mimetype.uncompressedSize > 100 || (await zip.text(mimetype)).trim() !== 'application/epub+zip') return REASONS.type;
    if (!names.has('META-INF/container.xml')) return REASONS.damaged;
    return null;
  } finally {
    await zip.close();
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

const baseName = (name: string) => name.replace(/\.(epub|pdf|cbz|zip|mobi|azw3?|prc|fb2|fbz|cb[r7t]|rar|7z|tar|docx|txt|text|md|markdown|x?html?)$/i, '').replace(/[_]+/g, ' ').trim() || 'Untitled';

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
      ...seriesOf(book.resources?.opf),
      cover: cover ? await shrinkCover(cover) : undefined,
    };
  } catch {
    return no(REASONS.unreadable);
  }
}

/** EPUB 3 names a series in one way, Calibre in another. */
function seriesOf(opf: Document | undefined) {
  if (!opf) return {};
  const metas = [...opf.getElementsByTagNameNS('*', 'meta')];
  const refines = (id: string, property: string) => metas.find((m) => m.getAttribute('refines') === `#${id}` && m.getAttribute('property') === property)?.textContent?.trim();
  for (const m of metas) {
    if (m.getAttribute('property') !== 'belongs-to-collection') continue;
    const id = m.getAttribute('id') ?? '';
    if (refines(id, 'collection-type') === 'series') return inSeries(m.textContent, parseFloat(refines(id, 'group-position') ?? ''));
  }
  const old = (name: string) => metas.find((m) => m.getAttribute('name') === `calibre:${name}`)?.getAttribute('content');
  return inSeries(old('series'), parseFloat(old('series_index') ?? ''));
}

/** MOBI and AZW3. Bought ones are nearly always protected, which the first record says. */
async function inspectKindle(file: File): Promise<Inspection> {
  const at = new DataView(await file.slice(78, 82).arrayBuffer()).getUint32(0);
  const record = new DataView(await file.slice(at, at + 40).arrayBuffer());
  if (record.byteLength < 40) return no(REASONS.damaged);
  if (record.getUint16(12) !== 0) return no(REASONS.kindle);
  try {
    const { makeBook } = await import('foliate-js/view.js');
    const book = await makeBook(file);
    if (!book.sections?.length) return no(REASONS.unreadable);
    const m = book.metadata ?? {};
    const cover = await Promise.resolve(book.getCover?.()).catch(() => null);
    const language = Array.isArray(m.language) ? m.language[0] : m.language;
    return {
      ok: true,
      format: record.getUint32(36) >= 8 ? 'azw3' : 'mobi',
      title: text(m.title).trim().slice(0, 500) || baseName(file.name),
      authors: authorsOf(m.author).slice(0, 500),
      language: language?.slice(0, 35),
      cover: cover ? await shrinkCover(cover) : undefined,
    };
  } catch {
    return no(REASONS.unreadable);
  }
}

/** FictionBook: one XML file with the pictures inside. */
async function inspectFb2(file: File): Promise<Inspection> {
  const bytes = await file.arrayBuffer();
  const encoding = /encoding\s*=\s*["']([\w-]+)["']/.exec(new TextDecoder('latin1').decode(bytes.slice(0, 200)))?.[1] ?? 'utf-8';
  try {
    const doc = new DOMParser().parseFromString(new TextDecoder(encoding).decode(bytes), 'application/xml');
    if (doc.querySelector('parsererror') || doc.documentElement.localName !== 'FictionBook') return no(REASONS.damaged);
    const said = (within: Element | null, name: string) => within?.querySelector(name)?.textContent?.trim() ?? '';
    const about = doc.querySelector('title-info');
    const authors = [...(about?.querySelectorAll('author') ?? [])].map((a) => ['first-name', 'middle-name', 'last-name'].map((n) => said(a, n)).filter(Boolean).join(' ') || said(a, 'nickname'));
    const sequence = about?.querySelector('sequence');
    const image = about?.querySelector('coverpage image');
    const id = [...(image?.attributes ?? [])].find((a) => a.localName === 'href')?.value.replace(/^#/, '');
    const data = id ? [...doc.querySelectorAll('binary')].find((b) => b.id === id)?.textContent : null;
    const cover = data ? await shrinkCover(new Blob([Uint8Array.from(atob(data.replace(/\s+/g, '')), (c) => c.charCodeAt(0))])) : undefined;
    return {
      ok: true,
      format: 'fb2',
      title: said(about, 'book-title').slice(0, 500) || baseName(file.name),
      authors: authors.filter(Boolean).join(', ').slice(0, 500),
      language: said(about, 'lang').slice(0, 35) || undefined,
      ...inSeries(sequence?.getAttribute('name'), parseFloat(sequence?.getAttribute('number') ?? '')),
      cover,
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
