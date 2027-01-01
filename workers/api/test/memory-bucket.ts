// An in-memory stand-in for the R2 binding: just the calls the storage driver makes.
export function memoryBucket(): R2Bucket & { objects: Map<string, Uint8Array> } {
  const objects = new Map<string, Uint8Array>();
  const uploads = new Map<string, Map<number, Uint8Array>>();
  const multipart = (key: string, uploadId: string) => ({
    key,
    uploadId,
    async uploadPart(n: number, body: ArrayBuffer) {
      uploads.get(uploadId)!.set(n, new Uint8Array(body));
      return { partNumber: n, etag: `etag-${n}` };
    },
    async complete(parts: { partNumber: number }[]) {
      const chunks = parts.map((p) => uploads.get(uploadId)!.get(p.partNumber)!);
      const out = new Uint8Array(chunks.reduce((a, b) => a + b.length, 0));
      let at = 0;
      for (const ch of chunks) out.set(ch, (at += ch.length) - ch.length);
      objects.set(key, out);
      uploads.delete(uploadId);
    },
    async abort() {
      uploads.delete(uploadId);
    },
  });
  return {
    objects,
    async createMultipartUpload(key: string) {
      const id = crypto.randomUUID();
      uploads.set(id, new Map());
      return multipart(key, id);
    },
    resumeMultipartUpload: multipart,
    async get(key: string, options?: { range?: { offset: number; length: number } }) {
      const all = objects.get(key);
      const at = options?.range;
      const data = at ? all?.slice(at.offset, at.offset + at.length) : all;
      return data ? { body: new Response(data).body, size: data.length } : null;
    },
    async delete(keys: string | string[]) {
      for (const key of [keys].flat()) objects.delete(key);
    },
  } as unknown as R2Bucket & { objects: Map<string, Uint8Array> };
}
