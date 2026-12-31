import { api, ApiError } from '@digibook/ui';
import type { AudioInfo } from './audio';
import { chunkCount, importBookKey, openChunk, type BookKey } from './bookcrypto';
import { FORMATS } from './formats';
import { flushProgress, OFFLINE_DAYS, pendingProgress, removeOffline, transact, type OfflineMeta } from './offline';

/**
 * Audiobooks are too big to download and open whole, as other books are. The service worker plays them piece by piece
 * (sw/sw.js); this side hands it the key, and keeps the pieces on the device when asked to.
 */
export type AudioMeta = OfflineMeta & { audio: AudioInfo & { ebookId: string | null } };
export interface AudioRecord {
  id: string;
  userId: string;
  meta: AudioMeta;
  key: BookKey;
  size: number;
  type: string;
  /** Every piece is on this device. Not kept: the record goes when the player closes. */
  kept: boolean;
  savedAt: number;
  expiresAt: number;
}
const run = <T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>) => transact('audio', mode, fn);

async function record(id: string, userId: string): Promise<AudioRecord | null> {
  const rec = (await run('readonly', (s) => s.get(id)).catch(() => undefined)) as AudioRecord | undefined;
  if (!rec || rec.userId !== userId) return null;
  if (rec.expiresAt > Date.now()) return rec;
  await removeOffline(id);
  return null;
}

async function fetchRecord(id: string, userId: string): Promise<AudioRecord> {
  const { key, nonce, chunkSize, ...meta } = await api<AudioMeta & { key: string; nonce: string; chunkSize: number }>(`/books/${id}/key`);
  return { id, userId, meta, key: await importBookKey(key, nonce, chunkSize, 'decrypt'), size: meta.size, type: FORMATS[meta.format], kept: false, savedAt: Date.now(), expiresAt: Date.now() + 2 * 86400_000 };
}

/** One encrypted piece, tried again when the connection drops for a moment. */
async function fetchPiece(id: string, i: number, signal?: AbortSignal): Promise<ArrayBuffer> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`/api/books/${id}/file?chunk=${i}`, { credentials: 'same-origin', signal }).catch(() => null);
    const data = res?.ok ? await res.arrayBuffer().catch(() => null) : null;
    if (data) return data;
    signal?.throwIfAborted();
    if (attempt >= 2 || (res && res.status < 500 && res.status !== 429)) throw new ApiError(res?.status ?? 0, 'stopped', 'The download stopped. Check your connection, then try again.');
    await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
  }
}

const canStream = async () => Boolean(navigator.serviceWorker?.controller) && (await fetch('/listen/ready').catch(() => null))?.status === 204;

/** The whole audiobook, opened: for saving the file, and for a browser that can't play it in pieces. */
export async function wholeAudio(id: string, userId: string, onProgress?: (f: number) => void, signal?: AbortSignal): Promise<{ file: File; meta: AudioMeta }> {
  const rec = (await record(id, userId)) ?? (await fetchRecord(id, userId));
  const total = chunkCount(rec.size, rec.key.chunkSize);
  const parts: Blob[] = [];
  for (let i = 0; i < total; i++) {
    const kept = rec.kept ? ((await transact('audiochunks', 'readonly', (s) => s.get([id, i]))) as { data: ArrayBuffer } | undefined) : undefined;
    parts.push(new Blob([await openChunk(rec.key, id, i, total, kept?.data ?? (await fetchPiece(id, i, signal)))]));
    onProgress?.((i + 1) / total);
  }
  return { file: new File(parts, `book.${rec.meta.format}`, { type: rec.type }), meta: rec.meta };
}

export interface OpenedAudio {
  meta: AudioMeta;
  src: string;
  kept: boolean;
  close(): void;
}
export async function openAudio(id: string, userId: string, onProgress: (f: number) => void, signal: AbortSignal): Promise<OpenedAudio> {
  if (navigator.onLine && pendingProgress(id)) await flushProgress().catch(() => {});
  const mine = await record(id, userId);
  let rec: AudioRecord;
  try {
    rec = await fetchRecord(id, userId);
    if (mine?.kept) rec = { ...rec, kept: true, savedAt: mine.savedAt, expiresAt: mine.expiresAt };
  } catch (err) {
    if (!mine?.kept || !(err instanceof ApiError) || err.status !== 0) throw err;
    rec = mine;
  }
  const pending = pendingProgress(id);
  const meta = pending ? { ...rec.meta, locator: pending.locator, progress: pending.progress } : rec.meta;
  signal.throwIfAborted();
  const stored = await run('readwrite', (s) => s.put(rec)).then(() => true, () => false);
  if (stored && (await canStream())) return { meta, src: `/listen/${id}`, kept: rec.kept, close: () => void (rec.kept || forget(id)) };
  const { file } = await wholeAudio(id, userId, onProgress, signal);
  const src = URL.createObjectURL(file);
  return { meta, src, kept: rec.kept, close: () => (URL.revokeObjectURL(src), void (rec.kept || forget(id))) };
}
/** Unless it was kept while it played. */
const forget = async (id: string) => {
  const now = (await run('readonly', (s) => s.get(id)).catch(() => undefined)) as AudioRecord | undefined;
  if (now && !now.kept) await run('readwrite', (s) => s.delete(id)).catch(() => {});
};

/** Keeps every piece, encrypted, for 30 days. A download that stopped goes on where it was. */
export async function keepAudio(id: string, userId: string, onProgress?: (f: number) => void): Promise<void> {
  const rec = await fetchRecord(id, userId);
  const total = chunkCount(rec.size, rec.key.chunkSize);
  for (let i = 0; i < total; i++) {
    const have = await transact('audiochunks', 'readonly', (s) => s.getKey([id, i]));
    if (!have) {
      const data = await fetchPiece(id, i);
      await openChunk(rec.key, id, i, total, data); // Only keep what opens.
      await transact('audiochunks', 'readwrite', (s) => s.put({ id, i, data }));
    }
    onProgress?.((i + 1) / total);
  }
  await run('readwrite', (s) => s.put({ ...rec, kept: true, savedAt: Date.now(), expiresAt: Date.now() + OFFLINE_DAYS * 86400_000 }));
  void navigator.storage?.persist?.().catch(() => false);
}
