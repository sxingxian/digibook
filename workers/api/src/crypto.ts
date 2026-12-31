import type { Env } from './env';

const enc = new TextEncoder();

export const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
export const unb64 = (s: string) => Uint8Array.from(atob(s), (ch) => ch.charCodeAt(0));

async function derive(env: Env, salt: string, info: string, usage: string[], algorithm: { name: 'AES-KW' | 'AES-GCM'; length: 256 }) {
  const base = await crypto.subtle.importKey('raw', enc.encode(env.FILE_KEY_SECRET), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: enc.encode(salt), info: enc.encode(info) }, base, algorithm, false, usage);
}

/** A reader's key-wrapping key: HKDF(FILE_KEY_SECRET, reader id). A leaked bucket or database row alone opens nothing. */
const readerKey = (env: Env, userId: string) => derive(env, userId, 'digibook book keys v1', ['wrapKey', 'unwrapKey'], { name: 'AES-KW', length: 256 });

/** A fresh 256-bit book key, returned raw (for the uploader's browser) and wrapped (for the database). */
export async function newBookKey(env: Env, userId: string): Promise<{ raw: Uint8Array; wrapped: Uint8Array }> {
  const raw = crypto.getRandomValues(new Uint8Array(32));
  const dek = await crypto.subtle.importKey('raw', raw, 'AES-GCM', true, ['encrypt', 'decrypt']);
  const wrapped = new Uint8Array(await crypto.subtle.wrapKey('raw', dek, await readerKey(env, userId), 'AES-KW'));
  return { raw, wrapped };
}

export async function openBookKey(env: Env, userId: string, wrapped: Uint8Array): Promise<Uint8Array> {
  const dek = await crypto.subtle.unwrapKey('raw', wrapped, await readerKey(env, userId), 'AES-KW', 'AES-GCM', true, ['encrypt', 'decrypt']);
  return new Uint8Array((await crypto.subtle.exportKey('raw', dek)) as ArrayBuffer);
}

/**
 * The codes in an author's single-use links: 128 bits of HMAC(FILE_KEY_SECRET, claim id). Made again whenever the author
 * downloads the unused ones, so only a hash is stored.
 */
export async function claimCodes(env: Env, ids: string[]): Promise<{ id: string; code: string; hash: Uint8Array }[]> {
  const base = await crypto.subtle.importKey('raw', enc.encode(env.FILE_KEY_SECRET), 'HKDF', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: enc.encode('claims'), info: enc.encode('digibook claim links v1') }, base, { name: 'HMAC', hash: 'SHA-256', length: 256 }, false, ['sign']);
  return Promise.all(
    ids.map(async (id) => {
      const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(id)));
      const code = b64(mac.subarray(0, 16)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      return { id, code, hash: new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(code))) };
    }),
  );
}

const credentialKey = (env: Env) => derive(env, 'storage', 'digibook storage credentials v1', ['encrypt', 'decrypt'], { name: 'AES-GCM', length: 256 });

/** Seals a secret for the database: 12-byte IV, then AES-GCM ciphertext. The id of what it belongs to is bound in as AAD. */
export async function sealSecret(env: Env, sourceId: string, secret: string): Promise<Uint8Array> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(sourceId) }, await credentialKey(env), enc.encode(secret));
  const out = new Uint8Array(12 + ct.byteLength);
  out.set(iv);
  out.set(new Uint8Array(ct), 12);
  return out;
}

export async function openSecret(env: Env, sourceId: string, sealed: Uint8Array): Promise<string> {
  const pt = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: sealed.slice(0, 12), additionalData: enc.encode(sourceId) },
    await credentialKey(env),
    sealed.slice(12),
  );
  return new TextDecoder().decode(pt);
}
