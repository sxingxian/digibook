/**
 * Book file encryption, done in the browser so storage only ever holds ciphertext.
 * The plaintext is cut into chunks of `chunkSize` bytes. Chunk i is sealed with AES-256-GCM using
 * IV = nonce with its last 4 bytes XORed with i, and AAD = "bookId:i:total", so chunks can't be swapped, dropped or
 * moved between books without decryption failing. Each sealed chunk is 16 bytes longer than its plaintext.
 */
const TAG = 16;
const enc = new TextEncoder();

export const fromB64 = (s: string) => Uint8Array.from(atob(s), (ch) => ch.charCodeAt(0));
export const toB64 = (b: Uint8Array) => {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
};

export interface BookKey {
  key: CryptoKey;
  nonce: Uint8Array;
  chunkSize: number;
}

export async function importBookKey(rawB64: string, nonceB64: string, chunkSize: number, usage: 'encrypt' | 'decrypt'): Promise<BookKey> {
  const key = await crypto.subtle.importKey('raw', fromB64(rawB64), 'AES-GCM', false, [usage]);
  return { key, nonce: fromB64(nonceB64), chunkSize };
}

function ivFor(nonce: Uint8Array, i: number): Uint8Array<ArrayBuffer> {
  const iv = new Uint8Array(12);
  iv.set(nonce);
  const view = new DataView(iv.buffer);
  view.setUint32(8, view.getUint32(8) ^ i);
  return iv;
}

const aad = (bookId: string, i: number, total: number) => enc.encode(`${bookId}:${i}:${total}`);

export const chunkCount = (size: number, chunkSize: number) => Math.ceil(size / chunkSize);

export async function sealChunk(k: BookKey, bookId: string, i: number, total: number, plain: ArrayBuffer): Promise<ArrayBuffer> {
  return crypto.subtle.encrypt({ name: 'AES-GCM', iv: ivFor(k.nonce, i), additionalData: aad(bookId, i, total) }, k.key, plain);
}

/** Opens one chunk. */
export const openChunk = (k: BookKey, bookId: string, i: number, total: number, sealed: ArrayBuffer): Promise<ArrayBuffer> =>
  crypto.subtle.decrypt({ name: 'AES-GCM', iv: ivFor(k.nonce, i), additionalData: aad(bookId, i, total) }, k.key, sealed);

/** Opens a whole downloaded file. Throws if any chunk was changed, reordered or cut off. */
export async function openFile(k: BookKey, bookId: string, size: number, sealed: ArrayBuffer): Promise<Blob> {
  const total = chunkCount(size, k.chunkSize);
  if (sealed.byteLength !== size + total * TAG) throw new Error('The downloaded file is incomplete.');
  const parts: ArrayBuffer[] = [];
  for (let i = 0; i < total; i++) {
    const start = i * (k.chunkSize + TAG);
    const end = Math.min(start + k.chunkSize + TAG, sealed.byteLength);
    parts.push(await openChunk(k, bookId, i, total, sealed.slice(start, end)));
  }
  return new Blob(parts);
}
