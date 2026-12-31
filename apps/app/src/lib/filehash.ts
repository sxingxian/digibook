/** MD5, only for KOReader's fingerprint of a file: browsers have no MD5, and nothing here depends on it being strong. */
export function md5(data: Uint8Array): string {
  const S = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
  const bytes = new Uint8Array((((data.length + 8) >> 6) + 1) * 64);
  bytes.set(data);
  bytes[data.length] = 0x80;
  const view = new DataView(bytes.buffer);
  view.setUint32(bytes.length - 8, data.length << 3, true);
  view.setUint32(bytes.length - 4, Math.floor(data.length / 2 ** 29), true);
  let [a0, b0, c0, d0] = [0x67452301, 0xefcdab89 | 0, 0x98badcfe | 0, 0x10325476];
  for (let at = 0; at < bytes.length; at += 64) {
    let [a, b, c, d] = [a0, b0, c0, d0];
    for (let i = 0; i < 64; i++) {
      const round = i >> 4;
      const f = round === 0 ? (b & c) | (~b & d) : round === 1 ? (d & b) | (~d & c) : round === 2 ? b ^ c ^ d : c ^ (b | ~d);
      const word = round === 0 ? i : round === 1 ? (5 * i + 1) % 16 : round === 2 ? (3 * i + 5) % 16 : (7 * i) % 16;
      const x = (a + f + Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) + view.getUint32(at + word * 4, true)) | 0;
      const turn = S[round * 4 + (i % 4)]!;
      [a, d, c, b] = [d, c, b, (b + ((x << turn) | (x >>> (32 - turn)))) | 0];
    }
    [a0, b0, c0, d0] = [(a0 + a) | 0, (b0 + b) | 0, (c0 + c) | 0, (d0 + d) | 0];
  }
  const out = new DataView(new ArrayBuffer(16));
  [a0, b0, c0, d0].forEach((n, i) => out.setInt32(i * 4, n, true));
  return [...new Uint8Array(out.buffer)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** How KOReader knows a book: 1 KB from the start, and from 1 KB, 4 KB, 16 KB and so on, as far as the file goes. */
export async function fileHash(file: Blob): Promise<string> {
  const parts: BlobPart[] = [];
  for (const at of [0, ...Array.from({ length: 11 }, (_, i) => 1024 * 4 ** i)]) {
    if (at >= file.size) break;
    parts.push(file.slice(at, at + 1024));
  }
  return md5(new Uint8Array(await new Blob(parts).arrayBuffer()));
}
