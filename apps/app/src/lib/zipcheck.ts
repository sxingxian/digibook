import type { ZipEntry } from 'foliate-js/vendor/zip.js';

const MB = 1024 * 1024;

/** Limits every zip must keep to before anything in it is unpacked: no odd paths, no passwords, no zip bombs. */
export function zipProblem(entries: ZipEntry[] | null): 'damaged' | 'password' | 'bomb' | null {
  if (!entries?.length || entries.length > 10_000) return 'damaged';
  let total = 0;
  for (const e of entries) {
    if (e.encrypted) return 'password';
    if (e.filename.startsWith('/') || e.filename.includes('\\') || e.filename.split('/').includes('..')) return 'damaged';
    total += e.uncompressedSize;
    if (e.uncompressedSize > 512 * MB || (e.uncompressedSize > 10 * MB && e.uncompressedSize > e.compressedSize * 200)) return 'bomb';
  }
  return total > 2048 * MB ? 'bomb' : null;
}

export async function openZip(file: Blob) {
  const { configure, ZipReader, BlobReader, TextWriter, BlobWriter } = await import('foliate-js/vendor/zip.js');
  configure({ useWebWorkers: false });
  const zip = new ZipReader(new BlobReader(file));
  const entries = await zip.getEntries().catch(() => null);
  return {
    entries,
    text: (e: ZipEntry) => e.getData(new TextWriter()) as Promise<string>,
    blob: (e: ZipEntry, type = '') => e.getData(new BlobWriter(type)) as Promise<Blob>,
    close: () => zip.close().catch(() => {}),
  };
}
