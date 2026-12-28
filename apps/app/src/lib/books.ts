import { api, ApiError } from '@digibook/ui';
import { chunkCount, importBookKey, openFile, sealChunk, toB64 } from './bookcrypto';
import { getOffline, pendingProgress, queueProgress, saveOffline } from './offline';

export interface Book {
  id: string;
  format: 'epub' | 'pdf';
  title: string;
  authors: string;
  sizeBytes: number;
  hasCover: boolean;
  createdAt: string;
  source: string;
  progress: number | null;
  locator: string | null;
  device: string | null;
  readAt: string | null;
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
export const finished = (b: Pick<Book, 'progress'>) => (b.progress ?? 0) >= 0.995;

/** The library, and a copy kept for when the device is offline (titles only; files stay encrypted). */
export const listBooks = () =>
  api<{ books: Book[] }>('/books').then(
    (r) => {
      localStorage.setItem('db-books-cache', JSON.stringify(r.books));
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

async function putPart(id: string, n: number, body: ArrayBuffer): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    let res: Response | null = null;
    try {
      res = await fetch(`/api/books/${id}/parts/${n}`, { method: 'PUT', body, credentials: 'same-origin', headers: { 'Content-Type': 'application/octet-stream' } });
    } catch {
      /* offline or dropped: retry below */
    }
    if (res?.ok) return;
    if (res && res.status < 500 && res.status !== 429) {
      const data = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
      throw new ApiError(res.status, data.error ?? 'error', data.message ?? 'The upload was refused.');
    }
    if (attempt >= 2) throw new ApiError(res?.status ?? 0, 'upload_failed', 'The upload kept failing. Check your connection and try again.');
    await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
  }
}

/** Encrypts and uploads one checked book, part by part. `onProgress` gets 0 to 1. Cleans up if anything fails. */
export async function uploadBook(
  file: File,
  meta: { format: 'epub' | 'pdf'; title: string; authors: string; language?: string; cover?: Blob },
  sourceId: string,
  onProgress: (fraction: number) => void,
): Promise<string> {
  const start = await api<{ id: string; key: string; nonce: string; chunkSize: number; parts: number }>('/books', {
    method: 'POST',
    body: { format: meta.format, title: meta.title, authors: meta.authors, language: meta.language, size: file.size, sourceId },
  });
  try {
    const key = await importBookKey(start.key, start.nonce, start.chunkSize, 'encrypt');
    const total = chunkCount(file.size, start.chunkSize);
    for (let i = 0; i < total; i++) {
      const plain = await file.slice(i * start.chunkSize, (i + 1) * start.chunkSize).arrayBuffer();
      await putPart(start.id, i + 1, await sealChunk(key, start.id, i, total, plain));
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

/** Downloads a book and decrypts it in this browser. `onProgress` gets 0 to 1 while downloading. */
export interface OpenedBook {
  id: string;
  file: File;
  format: 'epub' | 'pdf';
  title: string;
  authors: string;
  language: string | null;
  hasCover: boolean;
  source: string;
  createdAt: string;
  size: number;
  locator: string | null;
  progress: number | null;
  /** Opened from the copy kept on this device. */
  offline?: boolean;
}

type KeyMeta = Omit<OpenedBook, 'id' | 'file' | 'offline'> & { key: string; nonce: string; chunkSize: number };

async function downloadCipher(id: string, expected: number, onProgress?: (fraction: number) => void): Promise<ArrayBuffer> {
  const res = await fetch(`/api/books/${id}/file`, { credentials: 'same-origin' }).catch(() => null);
  if (!res) throw new ApiError(0, 'offline', "You're offline, and this book isn't kept on this device.");
  if (!res.ok || !res.body) {
    const data = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
    throw new ApiError(res.status, data.error ?? 'error', data.message ?? "We couldn't download this book. Try again in a moment.");
  }
  const buf = new Uint8Array(expected);
  let at = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (at + value.length > expected) throw new Error('The downloaded file is larger than expected.');
    buf.set(value, at);
    at += value.length;
    onProgress?.(at / expected);
  }
  return buf.buffer.slice(0, at);
}

/**
 * Opens a book: the offline copy on this device when there is one (no download), otherwise a download. Decrypted in
 * this browser either way. Works with no connection when the book is kept offline.
 */
export async function openBook(id: string, userId: string, onProgress?: (fraction: number) => void): Promise<OpenedBook> {
  const copy = await getOffline(id, userId).catch(() => null);
  let meta: KeyMeta | null = null;
  try {
    meta = await api<KeyMeta>(`/books/${id}/key`);
  } catch (err) {
    // Offline (or the API is unreachable): read the kept copy. Any answer from the API, like "not found", wins.
    if (!copy || !(err instanceof ApiError) || err.status !== 0) throw err;
  }
  const info = meta ?? copy!.meta;
  const pending = pendingProgress(id);
  const key = copy ? copy.key : await importBookKey(meta!.key, meta!.nonce, meta!.chunkSize, 'decrypt');
  const cipher = copy ? copy.cipher : await downloadCipher(id, meta!.size + chunkCount(meta!.size, meta!.chunkSize) * 16, onProgress);
  const blob = await openFile(key, id, info.size, cipher);
  const type = info.format === 'epub' ? 'application/epub+zip' : 'application/pdf';
  const { key: _k, nonce: _n, chunkSize: _c, ...rest } = (meta ?? { ...copy!.meta, key: '', nonce: '', chunkSize: 0 }) as KeyMeta;
  return { ...rest, ...(pending && !meta ? { locator: pending.locator, progress: pending.progress } : {}), id, file: new File([blob], `book.${info.format}`, { type }), offline: Boolean(copy) };
}

/** Keeps the encrypted file and a non-extractable key on this device for 30 days. */
export async function keepOffline(id: string, userId: string, onProgress?: (fraction: number) => void): Promise<void> {
  const meta = await api<KeyMeta>(`/books/${id}/key`);
  const key = await importBookKey(meta.key, meta.nonce, meta.chunkSize, 'decrypt');
  const cipher = await downloadCipher(id, meta.size + chunkCount(meta.size, meta.chunkSize) * 16, onProgress);
  await openFile(key, id, meta.size, cipher); // Only keep a copy that opens.
  const { key: _k, nonce: _n, chunkSize: _c, ...info } = meta;
  await saveOffline({ id, userId, meta: info, key, cipher });
}

/** Saves where the reader is. Called on page turns (debounced) and when the page is hidden. */
export function saveProgress(id: string, locator: string, progress: number, keepalive = false): Promise<unknown> {
  const p = Math.min(1, Math.max(0, progress));
  // Offline: keep it here and send it when the connection is back (lib/offline flushProgress).
  if (!navigator.onLine) return Promise.resolve(queueProgress(id, locator, p, deviceName()));
  return fetch(`/api/books/${id}/progress`, {
    method: 'PUT',
    credentials: 'same-origin',
    keepalive,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ locator, progress: p, device: deviceName() }),
  }).catch(() => queueProgress(id, locator, p, deviceName()));
}
