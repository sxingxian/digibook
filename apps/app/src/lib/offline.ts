import type { BookKey } from './bookcrypto';
import type { Format } from './formats';
import { clearPlaces } from './place';
import { clearRoom } from './room';

/**
 * Offline copies: the encrypted file and its book key, kept in this browser's IndexedDB for 30 days. The key is stored
 * as a non-extractable CryptoKey, so it can decrypt this one book but can't be read out as bytes. Signing out clears
 * every copy on the device.
 */
export const OFFLINE_DAYS = 30;
const DB = 'digibook-offline';
const STORE = 'books';
/** Bookmarks and highlights per book, with the changes still to be sent (lib/notes). */
export const NOTES = 'notes';

export interface OfflineMeta {
  format: Format;
  title: string;
  authors: string;
  series?: string | null;
  seriesIndex?: number | null;
  language: string | null;
  hasCover: boolean;
  source: string;
  createdAt: string;
  size: number;
  sealedAs?: string;
  locator: string | null;
  progress: number | null;
  /** Someone in the family shares it. */
  sharedBy?: string | null;
}
export interface OfflineRecord {
  id: string;
  userId: string;
  meta: OfflineMeta;
  key: BookKey;
  cipher: ArrayBuffer;
  savedAt: number;
  expiresAt: number;
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 3);
    req.onupgradeneeded = (e) => {
      if (e.oldVersion < 1) req.result.createObjectStore(STORE, { keyPath: 'id' }).createIndex('user', 'userId');
      if (e.oldVersion < 2) req.result.createObjectStore(NOTES, { keyPath: 'bookId' });
      if (e.oldVersion < 3) {
        // Audiobooks (lib/listen): the key, and the encrypted pieces one by one.
        req.result.createObjectStore('audio', { keyPath: 'id' });
        req.result.createObjectStore('audiochunks', { keyPath: ['id', 'i'] });
      }
    };
    // Another tab still has the old version open. Waiting for it could take forever.
    req.onblocked = () => reject(new Error('blocked'));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function transact<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(store, mode);
      const req = fn(tx.objectStore(store));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

const run = <T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>) => transact(STORE, mode, fn);

export const offlineSupported = () => typeof indexedDB !== 'undefined';

export async function saveOffline(rec: Omit<OfflineRecord, 'savedAt' | 'expiresAt'>): Promise<void> {
  const now = Date.now();
  await run('readwrite', (s) => s.put({ ...rec, savedAt: now, expiresAt: now + OFFLINE_DAYS * 86400_000 }));
  // Ask the browser not to evict these copies under storage pressure. It may still say no.
  void navigator.storage?.persist?.().catch(() => false);
}

/** The copy for this book and reader, unless it has expired (expired copies are removed). */
export async function getOffline(id: string, userId: string): Promise<OfflineRecord | null> {
  const rec = (await run('readonly', (s) => s.get(id)).catch(() => undefined)) as OfflineRecord | undefined;
  if (!rec || rec.userId !== userId) return null;
  if (rec.expiresAt < Date.now()) {
    await removeOffline(id);
    return null;
  }
  return rec;
}

/** Ids and expiry of this reader's offline books, without loading the files. */
export async function listOffline(userId: string): Promise<Map<string, number>> {
  if (!offlineSupported()) return new Map();
  const db = await open().catch(() => null);
  if (!db) return new Map();
  const out = new Map<string, number>();
  await new Promise<void>((resolve) => {
    const req = db.transaction(STORE).objectStore(STORE).index('user').openCursor(IDBKeyRange.only(userId));
    req.onsuccess = () => {
      const c = req.result;
      if (!c) return resolve();
      const v = c.value as OfflineRecord;
      if (v.expiresAt > Date.now()) out.set(v.id, v.expiresAt);
      c.continue();
    };
    req.onerror = () => resolve();
  });
  const audio = await new Promise<{ id: string; userId: string; kept: boolean; expiresAt: number }[]>((resolve) => {
    const req = db.transaction('audio').objectStore('audio').getAll();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve([]);
  });
  for (const a of audio) if (a.kept && a.userId === userId && a.expiresAt > Date.now()) out.set(a.id, a.expiresAt);
  db.close();
  return out;
}

/** Removes the copies of books that are no longer in the library. */
export async function keepOnly(ids: Set<string>): Promise<void> {
  if (!offlineSupported()) return;
  const all = [...(await run('readonly', (s) => s.getAllKeys())), ...(await transact('audio', 'readonly', (s) => s.getAllKeys()))] as string[];
  for (const id of all) if (!ids.has(id)) await removeOffline(id);
}
export async function removeOffline(id: string): Promise<void> {
  await run('readwrite', (s) => s.delete(id));
  await transact('audio', 'readwrite', (s) => s.delete(id));
  await transact('audiochunks', 'readwrite', (s) => s.delete(IDBKeyRange.bound([id, 0], [id, Infinity])));
}

/** Sign-out: no copy of any book stays on the device. */
export async function clearOffline(): Promise<void> {
  localStorage.removeItem('db-books-cache');
  localStorage.removeItem('db-pending-progress');
  localStorage.removeItem('db-reading-time');
  clearPlaces();
  clearRoom();
  if (!offlineSupported()) return;
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase(DB);
    req.onsuccess = req.onerror = req.onblocked = () => resolve();
  });
}

// ===== Reading position saved while offline =====

type Pending = Record<string, { locator: string; progress: number; device: string; at: number }>;
const PENDING = 'db-pending-progress';

export function queueProgress(id: string, locator: string, progress: number, device: string) {
  const all = JSON.parse(localStorage.getItem(PENDING) ?? '{}') as Pending;
  all[id] = { locator, progress, device, at: Date.now() };
  localStorage.setItem(PENDING, JSON.stringify(all));
}

export function pendingProgress(id: string) {
  return (JSON.parse(localStorage.getItem(PENDING) ?? '{}') as Pending)[id] ?? null;
}

/** Sends positions saved while offline, once the connection is back. `age` says how old each one is, so it can't replace a newer one from another device. */
export async function flushProgress(): Promise<void> {
  const all = JSON.parse(localStorage.getItem(PENDING) ?? '{}') as Pending;
  for (const [id, p] of Object.entries(all)) {
    const res = await fetch(`/api/books/${id}/progress`, {
      method: 'PUT',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ locator: p.locator, progress: p.progress, device: p.device, age: Math.max(0, Date.now() - p.at) }),
    }).catch(() => null);
    if (!res || res.status === 401 || res.status >= 500) return; // Still offline, or not a time to ask: keep it for the next try.
    const now = JSON.parse(localStorage.getItem(PENDING) ?? '{}') as Pending;
    if (now[id]?.at === p.at) delete now[id];
    localStorage.setItem(PENDING, JSON.stringify(now));
  }
}
