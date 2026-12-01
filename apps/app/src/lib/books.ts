import { api, ApiError } from '@digibook/ui';
import { chunkCount, importBookKey, openFile, sealChunk, toB64 } from './bookcrypto';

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

export const listBooks = () => api<{ books: Book[] }>('/books').then((r) => r.books);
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
}

export async function openBook(id: string, onProgress?: (fraction: number) => void): Promise<OpenedBook> {
  const meta = await api<Omit<OpenedBook, 'id' | 'file'> & { key: string; nonce: string; chunkSize: number }>(`/books/${id}/key`);
  const res = await fetch(`/api/books/${id}/file`, { credentials: 'same-origin' });
  if (!res.ok || !res.body) {
    const data = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
    throw new ApiError(res.status, data.error ?? 'error', data.message ?? "We couldn't download this book. Try again in a moment.");
  }
  const expected = meta.size + chunkCount(meta.size, meta.chunkSize) * 16;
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
  const key = await importBookKey(meta.key, meta.nonce, meta.chunkSize, 'decrypt');
  const blob = await openFile(key, id, meta.size, buf.buffer.slice(0, at));
  const type = meta.format === 'epub' ? 'application/epub+zip' : 'application/pdf';
  const { key: _k, nonce: _n, chunkSize: _c, ...rest } = meta;
  return { ...rest, id, file: new File([blob], `book.${meta.format}`, { type }) };
}

/** Saves where the reader is. Called on page turns (debounced) and when the page is hidden. */
export function saveProgress(id: string, locator: string, progress: number, keepalive = false): Promise<unknown> {
  return fetch(`/api/books/${id}/progress`, {
    method: 'PUT',
    credentials: 'same-origin',
    keepalive,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ locator, progress: Math.min(1, Math.max(0, progress)), device: deviceName() }),
  }).catch(() => {});
}
