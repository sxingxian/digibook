import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { chunkCount, importBookKey, openFile, sealChunk, toB64 } from '../src/lib/bookcrypto';
import { checkEpubZip } from '../src/lib/inspect';
import { stripScripts } from '../src/lib/sanitize';

async function seal(plain: Uint8Array, chunkSize: number, id = 'book-1') {
  const raw = toB64(crypto.getRandomValues(new Uint8Array(32)));
  const nonce = toB64(crypto.getRandomValues(new Uint8Array(12)));
  const enc = await importBookKey(raw, nonce, chunkSize, 'encrypt');
  const total = chunkCount(plain.length, chunkSize);
  const parts: Uint8Array[] = [];
  for (let i = 0; i < total; i++) parts.push(new Uint8Array(await sealChunk(enc, id, i, total, plain.slice(i * chunkSize, (i + 1) * chunkSize).buffer)));
  const dec = await importBookKey(raw, nonce, chunkSize, 'decrypt');
  return { parts, dec };
}
const join = (parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  parts.reduce((at, p) => (out.set(p, at), at + p.length), 0);
  return out.buffer;
};

describe('book encryption', () => {
  const plain = crypto.getRandomValues(new Uint8Array(2500));

  it('round-trips a file cut into chunks', async () => {
    const { parts, dec } = await seal(plain, 1000);
    expect(parts.map((p) => p.length)).toEqual([1016, 1016, 516]);
    const back = new Uint8Array(await (await openFile(dec, 'book-1', plain.length, join(parts))).arrayBuffer());
    expect(back).toEqual(plain);
  });

  it('refuses reordered chunks, another book id, and a cut-off file', async () => {
    const { parts, dec } = await seal(plain, 1000);
    await expect(openFile(dec, 'book-1', plain.length, join([parts[1]!, parts[0]!, parts[2]!]))).rejects.toThrow();
    await expect(openFile(dec, 'book-2', plain.length, join(parts))).rejects.toThrow();
    await expect(openFile(dec, 'book-1', plain.length, join(parts.slice(0, 2)))).rejects.toThrow();
  });
});

const epub = (extra: Record<string, Uint8Array> = {}) =>
  new Blob([
    zipSync({
      mimetype: strToU8('application/epub+zip'),
      'META-INF/container.xml': strToU8('<container/>'),
      'OEBPS/ch1.xhtml': strToU8('<html><body><p>Hello</p></body></html>'),
      ...extra,
    }),
  ]);

describe('EPUB checks', () => {
  it('accepts a plain EPUB, and one with only font obfuscation', async () => {
    expect(await checkEpubZip(epub())).toBeNull();
    const fonts = `<encryption><EncryptedData><EncryptionMethod Algorithm="http://www.idpf.org/2008/embedding"/></EncryptedData></encryption>`;
    expect(await checkEpubZip(epub({ 'META-INF/encryption.xml': strToU8(fonts) }))).toBeNull();
  });

  it('names the DRM it finds', async () => {
    expect(await checkEpubZip(epub({ 'META-INF/rights.xml': strToU8('<rights/>') }))).toMatch(/Adobe DRM/);
    expect(await checkEpubZip(epub({ 'META-INF/sinf.xml': strToU8('<sinf/>') }))).toMatch(/Apple Books/);
    expect(await checkEpubZip(epub({ 'META-INF/license.lcpl': strToU8('{}') }))).toMatch(/Readium LCP/);
    const aes = `<encryption><EncryptedData><EncryptionMethod Algorithm="http://www.w3.org/2001/04/xmlenc#aes128-cbc"/></EncryptedData></encryption>`;
    expect(await checkEpubZip(epub({ 'META-INF/encryption.xml': strToU8(aes) }))).toMatch(/DRM/);
  });

  it('refuses zip bombs, unsafe paths and non-EPUB zips', async () => {
    const big = new Uint8Array(30 * 1024 * 1024); // all zeros: compresses about 1000 to 1
    expect(await checkEpubZip(epub({ 'OEBPS/huge.bin': big }))).toMatch(/unpacks/);
    expect(await checkEpubZip(epub({ '../evil.xhtml': strToU8('x') }))).toMatch(/damaged/);
    expect(await checkEpubZip(new Blob([zipSync({ 'a.txt': strToU8('hi') })]))).toMatch(/not a book file/);
  });
});

describe('book page cleaning', () => {
  it('removes scripts, event handlers and javascript: links', () => {
    const out = stripScripts(`<p onclick="steal()">Hi</p><script>alert(1)</script><script src="x.js"/><a href="javascript:alert(1)">x</a><img src=x onerror=alert(1)>`);
    expect(out).not.toMatch(/script|onclick|onerror|javascript:/i);
    expect(out).toContain('<p>Hi</p>');
  });
});
