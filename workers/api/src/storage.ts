/**
 * Where book files live. One small interface, two drivers: digibook's hosted storage (the R2 binding) and a reader's
 * own S3-compatible bucket (MinIO or Garage on a NAS behind Cloudflare Tunnel, Backblaze B2, Wasabi, AWS S3).
 * The browser never talks to storage: every byte goes through the API, which checks the session first. Files are
 * already encrypted when they arrive, so storage only ever holds ciphertext.
 */
import { AwsClient } from 'aws4fetch';
import { openSecret } from './crypto';
import type { Env } from './env';

export interface Part {
  n: number;
  etag: string;
}

export interface Driver {
  create(key: string): Promise<string>;
  putPart(key: string, uploadId: string, n: number, body: ArrayBuffer): Promise<string>;
  complete(key: string, uploadId: string, parts: Part[]): Promise<void>;
  abort(key: string, uploadId: string): Promise<void>;
  /** The whole file, or `length` bytes of it from `offset` on. */
  get(key: string, range?: { offset: number; length: number }): Promise<{ body: ReadableStream; size: number } | null>;
  remove(key: string): Promise<void>;
}

export interface SourceRow {
  id: string;
  kind: 'r2' | 's3';
  endpoint: string | null;
  bucket: string | null;
  region: string | null;
  accessKeyId: string | null;
  secretEnc: Uint8Array | null;
}

export class StorageError extends Error {}

export function r2Driver(bucket: R2Bucket): Driver {
  return {
    async create(key) {
      return (await bucket.createMultipartUpload(key)).uploadId;
    },
    async putPart(key, uploadId, n, body) {
      return (await bucket.resumeMultipartUpload(key, uploadId).uploadPart(n, body)).etag;
    },
    async complete(key, uploadId, parts) {
      await bucket.resumeMultipartUpload(key, uploadId).complete(parts.map((p) => ({ partNumber: p.n, etag: p.etag })));
    },
    async abort(key, uploadId) {
      await bucket.resumeMultipartUpload(key, uploadId).abort();
    },
    async get(key, range) {
      const obj = await bucket.get(key, range && { range });
      return obj ? { body: obj.body, size: range?.length ?? obj.size } : null;
    },
    async remove(key) {
      await bucket.delete(key);
    },
  };
}

const xmlEscape = (s: string) => s.replace(/[<>&'"]/g, (ch) => `&#${ch.charCodeAt(0)};`);

/** S3 API over fetch, signed with SigV4. Path-style URLs, so any S3-compatible gateway works. */
export function s3Driver(cfg: { endpoint: string; bucket: string; region: string; accessKeyId: string; secretAccessKey: string }): Driver {
  const aws = new AwsClient({ accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey, service: 's3', region: cfg.region, retries: 1 });
  const url = (key: string, query = '') => `${cfg.endpoint}/${encodeURIComponent(cfg.bucket)}/${key.split('/').map(encodeURIComponent).join('/')}${query}`;
  async function call(method: string, target: string, body?: BodyInit, ok = [200], more: Record<string, string> = {}): Promise<Response> {
    let res: Response;
    try {
      res = await aws.fetch(target, { method, body, headers: { 'x-amz-content-sha256': 'UNSIGNED-PAYLOAD', ...more } });
    } catch {
      throw new StorageError('The storage source could not be reached.');
    }
    if (!ok.includes(res.status)) {
      const text = (await res.text().catch(() => '')).slice(0, 400);
      const code = /<Code>([^<]{1,80})<\/Code>/.exec(text)?.[1];
      throw new StorageError(`The storage source refused the request (${res.status}${code ? `, ${code}` : ''}).`);
    }
    return res;
  }
  return {
    async create(key) {
      const text = await (await call('POST', url(key, '?uploads'))).text();
      const id = /<UploadId>([^<]+)<\/UploadId>/.exec(text)?.[1];
      if (!id) throw new StorageError('The storage source did not start the upload.');
      return id;
    },
    async putPart(key, uploadId, n, body) {
      const res = await call('PUT', url(key, `?partNumber=${n}&uploadId=${encodeURIComponent(uploadId)}`), body);
      const etag = res.headers.get('ETag');
      if (!etag) throw new StorageError('The storage source did not confirm a part.');
      return etag;
    },
    async complete(key, uploadId, parts) {
      const xml = `<CompleteMultipartUpload>${parts.map((p) => `<Part><PartNumber>${p.n}</PartNumber><ETag>${xmlEscape(p.etag)}</ETag></Part>`).join('')}</CompleteMultipartUpload>`;
      const text = await (await call('POST', url(key, `?uploadId=${encodeURIComponent(uploadId)}`), xml)).text();
      // S3 can answer 200 with an error body.
      if (text.includes('<Error>')) throw new StorageError('The storage source could not finish the upload.');
    },
    async abort(key, uploadId) {
      await call('DELETE', url(key, `?uploadId=${encodeURIComponent(uploadId)}`), undefined, [200, 204, 404]);
    },
    async get(key, range) {
      // 206 only: a store that ignores the range would send the whole file for each piece.
      const res = await call('GET', url(key), undefined, range ? [206, 404] : [200, 404], range && { Range: `bytes=${range.offset}-${range.offset + range.length - 1}` });
      if (res.status === 404 || !res.body) return null;
      return { body: res.body, size: Number(res.headers.get('Content-Length')) || 0 };
    },
    async remove(key) {
      await call('DELETE', url(key), undefined, [200, 204, 404]);
    },
  };
}

export async function driverFor(env: Env, src: SourceRow): Promise<Driver> {
  if (src.kind === 'r2') return r2Driver(env.BOOKS);
  if (!src.endpoint || !src.bucket || !src.accessKeyId || !src.secretEnc) throw new StorageError('This storage source is incomplete.');
  return s3Driver({
    endpoint: src.endpoint,
    bucket: src.bucket,
    region: src.region || 'auto',
    accessKeyId: src.accessKeyId,
    secretAccessKey: await openSecret(env, src.id, src.secretEnc),
  });
}

/** Write, read back and delete a small object: the check a new source must pass before it is saved. */
export async function testDriver(driver: Driver): Promise<void> {
  const key = `digibook-check/${crypto.randomUUID()}`;
  const probe = crypto.getRandomValues(new Uint8Array(32));
  const id = await driver.create(key);
  try {
    const etag = await driver.putPart(key, id, 1, probe.buffer);
    await driver.complete(key, id, [{ n: 1, etag }]);
  } catch (err) {
    await driver.abort(key, id).catch(() => {});
    throw err;
  }
  const got = await driver.get(key);
  const back = got ? new Uint8Array(await new Response(got.body).arrayBuffer()) : null;
  await driver.remove(key);
  if (!back || back.length !== probe.length || back.some((b, i) => b !== probe[i])) throw new StorageError('The test file did not read back correctly.');
}
