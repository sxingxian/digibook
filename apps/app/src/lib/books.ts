import { api, ApiError } from '@digibook/ui';
import { chunkCount, importBookKey, openFile, sealChunk, toB64 } from './bookcrypto';
import { flushProgress, getOffline, keepOnly, pendingProgress, queueProgress, saveOffline } from './offline';
import { fileHash } from './filehash';
import { FORMATS, isAudio, type Format } from './formats';
import type { AudioInfo } from './audio';
import { listNotes } from './notes';

export type Status = 'to_read' | 'reading' | 'finished';
export const STATUSES: [Status, string][] = [['to_read', 'To read'], ['reading', 'Reading'], ['finished', 'Finished']];

export interface Book {
  id: string;
  format: Format;
  title: string;
  authors: string;
  series: string | null;
  seriesIndex: number | null;
  /** Set by the reader. null: it follows from the position (statusOf). */
  readingStatus: Status | null;
  sizeBytes: number;
  hasCover: boolean;
  createdAt: string;
  source: string;
  progress: number | null;
  locator: string | null;
  device: string | null;
  readAt: string | null;
  /** Audiobooks: seconds, and the ebook of the same work. */
  duration?: number | null;
  ebookId?: string | null;
  /** Set when someone in the family shares it: their name. */
  sharedBy?: string;
}

export interface Source {
  id: string;
  kind: 'r2' | 's3';
  name: string;
  endpoint: string | null;
  bucket: string | null;
  status: 'ok' | 'failing';
  lastCheckAt: string | null;
  books: number;
  bytes: number;
  usable: boolean;
}

/** The library as last seen on this device, to show at once while the fresh list loads. */
export const cachedBooks = (): Book[] | null => {
  try {
    return JSON.parse(localStorage.getItem('db-books-cache') ?? 'null') as Book[] | null;
  } catch {
    return null;
  }
};
export const statusOf = (b: Pick<Book, 'progress'> & { readingStatus?: Status | null }): Status => b.readingStatus ?? ((b.progress ?? 0) >= 0.995 ? 'finished' : b.progress ? 'reading' : 'to_read');
export const finished = (b: Parameters<typeof statusOf>[0]) => statusOf(b) === 'finished';

/** "Captain Nemo 2" */
export const seriesLine = (b: Pick<Book, 'series' | 'seriesIndex'>) => [b.series, b.seriesIndex].filter((x) => x !== null && x !== undefined).join(' ');
const sameSeries = (a: string | null | undefined, b: string | null | undefined) => Boolean(a && b && a.trim().toLowerCase() === b.trim().toLowerCase());
/** The book that follows in its series: the lowest number above this one's. */
export function nextInSeries(book: { id: string; series?: string | null; seriesIndex?: number | null }, all: Book[]): Book | null {
  if (typeof book.seriesIndex !== 'number') return null;
  const later = all.filter((b) => b.id !== book.id && sameSeries(b.series, book.series) && b.seriesIndex !== null && b.seriesIndex > book.seriesIndex!);
  return later.sort((a, b) => a.seriesIndex! - b.seriesIndex!)[0] ?? null;
}
export const updateBook = (id: string, patch: Partial<Pick<Book, 'title' | 'authors' | 'series' | 'seriesIndex' | 'readingStatus' | 'ebookId'>>) => api(`/books/${id}`, { method: 'PATCH', body: patch });

/** The library, and a copy kept for when the device is offline (titles only; files stay encrypted). */
export const listBooks = () =>
  api<{ books: Book[] }>('/books').then(
    (r) => {
      localStorage.setItem('db-books-cache', JSON.stringify(r.books));
      void keepOnly(new Set(r.books.map((b) => b.id))).catch(() => {}); // Deleted elsewhere, or no longer shared.
      return r.books;
    },
    (err) => {
      const cached = err instanceof ApiError && err.status === 0 ? cachedBooks() : null;
      if (cached) return cached;
      throw err;
    },
  );
export const listSources = () => api<{ sources: Source[]; hosted: { allowed: boolean; cap: number | null; used: number } }>('/storage');

/** A short, non-identifying name for this device, shown as "synced from …". */
export function deviceName(): string {
  const ua = navigator.userAgent;
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : 'Browser';
  return os;
}

/** XMLHttpRequest, because fetch can't say how much of an upload has gone. Null when the connection failed. */
const put = (url: string, body: ArrayBuffer, onSent: (bytes: number) => void) =>
  new Promise<{ status: number; text: string } | null>((resolve) => {
    const x = new XMLHttpRequest();
    x.open('PUT', url);
    x.setRequestHeader('Content-Type', 'application/octet-stream');
    x.upload.onprogress = (e) => onSent(Math.min(e.loaded, body.byteLength));
    x.onload = () => resolve({ status: x.status, text: x.responseText });
    x.onerror = x.onabort = x.ontimeout = () => resolve(null);
    x.send(body);
  });

async function putPart(id: string, n: number, body: ArrayBuffer, onSent: (bytes: number) => void): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    const res = await put(`/api/books/${id}/parts/${n}`, body, onSent); // Null when offline or dropped: retried below.
    if (res && res.status >= 200 && res.status < 300) return;
    if (res && res.status < 500 && res.status !== 429) {
      let data: { error?: string; message?: string } = {};
      try {
        data = JSON.parse(res.text);
      } catch {
        /* not our API's answer: the general message below */
      }
      throw new ApiError(res.status, data.error ?? 'error', data.message ?? 'The upload was refused.');
    }
    if (attempt >= 2) throw new ApiError(res?.status ?? 0, 'upload_failed', 'The upload kept failing. Check your connection and try again.');
    await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
  }
}

/** Encrypts and uploads one checked book, part by part. `onProgress` gets 0 to 1; at 1 every part is stored and only the finishing is left. Cleans up if anything fails. */
export async function uploadBook(
  file: File,
  meta: { format: Format; title: string; authors: string; language?: string; series?: string; seriesIndex?: number; cover?: Blob; audio?: AudioInfo & { ebookId?: string | null } },
  sourceId: string | null,
  onProgress: (fraction: number) => void,
  /** An author publishes it (lib/editions); with an id, as the new version of that book. */
  publish?: { id: string | null },
): Promise<string> {
  const start = await api<{ id: string; key: string; nonce: string; chunkSize: number; parts: number }>('/books', {
    method: 'POST',
    body: { format: meta.format, title: meta.title, authors: meta.authors, language: meta.language, series: meta.series, seriesIndex: meta.seriesIndex, audio: meta.audio, size: file.size, sourceId: sourceId ?? undefined, publish, fileHash: await fileHash(file) },
  });
  try {
    const key = await importBookKey(start.key, start.nonce, start.chunkSize, 'encrypt');
    const total = chunkCount(file.size, start.chunkSize);
    for (let i = 0; i < total; i++) {
      const plain = await file.slice(i * start.chunkSize, (i + 1) * start.chunkSize).arrayBuffer();
      await putPart(start.id, i + 1, await sealChunk(key, start.id, i, total, plain), (sent) => onProgress(Math.min(0.999, (i * start.chunkSize + sent) / file.size)));
      onProgress((i + 1) / total);
    }
    const cover = meta.cover ? { cover: toB64(new Uint8Array(await meta.cover.arrayBuffer())), coverType: meta.cover.type } : {};
    await api(`/books/${start.id}/complete`, { method: 'POST', body: cover });
    return start.id;
  } catch (err) {
    await api(`/books/${start.id}`, { method: 'DELETE' }).catch(() => {});
    throw err;
  }
}

export interface OpenedBook {
  id: string;
  file: File;
  format: Format;
  title: string;
  authors: string;
  /** Missing in a copy kept offline before these were kept. */
  series?: string | null;
  seriesIndex?: number | null;
  readingStatus?: Status | null;
  language: string | null;
  hasCover: boolean;
  source: string;
  createdAt: string;
  size: number;
  /** Its fingerprint for KOReader is known. */
  hashed?: boolean;
  sharedBy?: string | null;
  locator: string | null;
  progress: number | null;
  /** Opened from the copy kept on this device. */
  offline?: boolean;
}

type KeyMeta = Omit<OpenedBook, 'id' | 'file' | 'offline'> & { key: string; nonce: string; chunkSize: number; /** The id the pieces were sealed with: another one for a book from an author. */ sealedAs?: string };

const QUIET_TICKS = 3;
const TICK_MS = 10_000;

/** Downloads the encrypted file. Gives up when nothing has arrived for half a minute, so a dead connection doesn't look like a slow one. */
async function downloadCipher(id: string, expected: number, onProgress?: (fraction: number) => void, signal?: AbortSignal): Promise<ArrayBuffer> {
  const stop = new AbortController();
  let quiet = 0; // Counted in ticks, not by the clock: a phone that slept is not a silent connection.
  const watch = setInterval(() => ++quiet >= QUIET_TICKS && stop.abort(), TICK_MS);
  signal?.addEventListener('abort', () => stop.abort(), { once: true });
  try {
    return await receive(id, expected, stop.signal, (f) => ((quiet = 0), onProgress?.(f)));
  } finally {
    clearInterval(watch);
  }
}

const stopped = () => new ApiError(0, 'stopped', 'The download stopped. Check your connection, then try again.');

async function receive(id: string, expected: number, signal: AbortSignal, onProgress: (fraction: number) => void): Promise<ArrayBuffer> {
  const res = await fetch(`/api/books/${id}/file`, { credentials: 'same-origin', signal }).catch(() => null);
  if (!res && navigator.onLine) throw stopped();
  if (!res) throw new ApiError(0, 'offline', "You're offline, and this book isn't kept on this device.");
  if (!res.ok || !res.body) {
    const data = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
    throw new ApiError(res.status, data.error ?? 'error', data.message ?? "We couldn't download this book. Try again in a moment.");
  }
  const buf = new Uint8Array(expected);
  let at = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read().catch(() => {
      throw stopped();
    });
    if (done) break;
    if (at + value.length > expected) throw new Error('The downloaded file is larger than expected.');
    buf.set(value, at);
    at += value.length;
    onProgress(at / expected);
  }
  if (at < expected) throw stopped();
  return buf.buffer;
}

/**
 * Opens a book: the offline copy on this device when there is one (no download), otherwise a download. Decrypted in
 * this browser either way. Works with no connection when the book is kept offline. `onInfo` gets the title and the rest as
 * soon as they are known, and whether the copy on this device is used; `onProgress` gets 0 to 1 while downloading.
 */
export async function openBook(id: string, userId: string, on: { onInfo?: (info: Pick<OpenedBook, 'format' | 'title' | 'authors' | 'hasCover' | 'size' | 'locator' | 'progress'>, local: boolean) => void; onProgress?: (fraction: number) => void; signal?: AbortSignal } = {}): Promise<OpenedBook> {
  let copy = await getOffline(id, userId).catch(() => null);
  let meta: KeyMeta | null = null;
  // A position read offline goes up first, or the book would open at the older one.
  if (navigator.onLine && pendingProgress(id)) await flushProgress().catch(() => {});
  try {
    meta = await api<KeyMeta>(`/books/${id}/key`);
  } catch (err) {
    // Offline (or the API is unreachable): read the kept copy. Any answer from the API, like "not found", wins.
    if (!copy || !(err instanceof ApiError) || err.status !== 0) throw err;
  }
  // The author put up a new version: the kept copy is the old one.
  if (copy && meta && (meta.sealedAs ?? id) !== (copy.meta.sealedAs ?? id)) copy = null;
  const info = meta ?? copy!.meta;
  on.onInfo?.({ format: info.format, title: info.title, authors: info.authors, hasCover: info.hasCover, size: info.size, locator: info.locator, progress: info.progress }, Boolean(copy));
  // An audiobook is played piece by piece (lib/listen), never downloaded whole to look at.
  if (isAudio(info.format)) throw new ApiError(409, 'audio', 'This is an audiobook.');
  const pending = pendingProgress(id);
  const key = copy ? copy.key : await importBookKey(meta!.key, meta!.nonce, meta!.chunkSize, 'decrypt');
  const cipher = copy ? copy.cipher : await downloadCipher(id, meta!.size + chunkCount(meta!.size, meta!.chunkSize) * 16, on.onProgress, on.signal);
  const blob = await openFile(key, info.sealedAs ?? id, info.size, cipher);
  const { key: _k, nonce: _n, chunkSize: _c, ...rest } = (meta ?? { ...copy!.meta, key: '', nonce: '', chunkSize: 0 }) as KeyMeta;
  const file = new File([blob], `book.${info.format}`, { type: FORMATS[info.format] });
  if (meta?.hashed === false) void fileHash(file).then((h) => api(`/books/${id}/hash`, { method: 'PUT', body: { fileHash: h } })).catch(() => {});
  return { ...rest, ...(pending && !meta ? { locator: pending.locator, progress: pending.progress } : {}), id, file, offline: Boolean(copy) };
}

/** Keeps the encrypted file and a non-extractable key on this device for 30 days. */
export async function keepOffline(id: string, userId: string, onProgress?: (fraction: number) => void): Promise<void> {
  const meta = await api<KeyMeta>(`/books/${id}/key`);
  const key = await importBookKey(meta.key, meta.nonce, meta.chunkSize, 'decrypt');
  const cipher = await downloadCipher(id, meta.size + chunkCount(meta.size, meta.chunkSize) * 16, onProgress);
  await openFile(key, meta.sealedAs ?? id, meta.size, cipher); // Only keep a copy that opens.
  const { key: _k, nonce: _n, chunkSize: _c, ...info } = meta;
  await saveOffline({ id, userId, meta: info, key, cipher });
  await listNotes(id).catch(() => {}); // Its highlights too.
}

/** Saves where the reader is. Called on page turns (debounced) and when the page is hidden. */
export function saveProgress(id: string, locator: string, progress: number, keepalive = false, xpointer?: string): Promise<unknown> {
  const p = Math.min(1, Math.max(0, progress));
  // Offline: keep it here and send it when the connection is back (lib/offline flushProgress).
  if (!navigator.onLine) return Promise.resolve(queueProgress(id, locator, p, deviceName()));
  return fetch(`/api/books/${id}/progress`, {
    method: 'PUT',
    credentials: 'same-origin',
    keepalive,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ locator, progress: p, xpointer, device: deviceName() }),
  }).catch(() => queueProgress(id, locator, p, deviceName()));
}
