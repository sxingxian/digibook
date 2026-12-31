import { Zip, ZipPassThrough } from 'fflate';
import { ArchiveReader, libarchiveWasm } from 'libarchive-wasm';
import wasmUrl from 'libarchive-wasm/dist/libarchive.wasm?url';
import { PICTURE } from './comic';

export type Unpacked = { ok: true; zip: Blob } | { ok: false; problem: 'password' | 'damaged' | 'bomb' | 'type' };

const MAX_ENTRIES = 10_000;

/** A comic in RAR, 7-Zip or TAR as a plain zip of its pictures. Nothing else in the file is unpacked. */
async function unpack(file: File, max: number): Promise<Unpacked> {
  const lib = await libarchiveWasm({ locateFile: () => wasmUrl } as object);
  const reader = new ArchiveReader(lib, new Int8Array(await file.arrayBuffer()));
  const parts: BlobPart[] = [];
  // The pictures are packed already, so they are only put in the zip, not squeezed again.
  const zip = new Zip((err, chunk) => {
    if (err) throw err;
    parts.push(chunk as Uint8Array<ArrayBuffer>);
  });
  const names = new Set<string>();
  let [seen, total, pictures] = [0, 0, 0];
  try {
    for (const entry of reader.entries()) {
      if (++seen > MAX_ENTRIES) return { ok: false, problem: 'damaged' };
      if (entry.isEncrypted()) return { ok: false, problem: 'password' };
      let name = entry.getPathname().split(/[\\/]+/).filter((s) => s && s !== '.' && s !== '..').join('/');
      const picture = PICTURE.test(name);
      // "Invalid": the archive doesn't say, which some tools leave out.
      if (!/^(File|Invalid)$/.test(entry.getFiletype()) || !(picture || /(^|\/)ComicInfo\.xml$/i.test(name))) continue;
      const size = entry.getSize();
      total += size;
      // Said before anything is unpacked: the result has to fit the same limit as any other book.
      if (size < 0 || total > max) return { ok: false, problem: 'bomb' };
      const data = entry.readData();
      if (!data?.length) continue;
      // Old archives lose letters of some languages, which can leave two pages with one name.
      if (names.has(name)) name = name.replace(/(\.\w+)$/, `~${seen}$1`);
      names.add(name);
      const out = new ZipPassThrough(name);
      zip.add(out);
      out.push(new Uint8Array(data), true); // A copy: the library reuses its memory.
      if (picture) pictures++;
    }
    zip.end();
    if (!pictures && reader.hasEncryptedData()) return { ok: false, problem: 'password' }; // Even the names are locked.
    return pictures ? { ok: true, zip: new Blob(parts, { type: 'application/vnd.comicbook+zip' }) } : { ok: false, problem: 'type' };
  } catch (err) {
    return { ok: false, problem: /passphrase|encrypt/i.test(String(err)) ? 'password' : 'damaged' };
  }
}

self.onmessage = async (e: MessageEvent<{ file: File; max: number }>) => {
  postMessage(await unpack(e.data.file, e.data.max).catch((): Unpacked => ({ ok: false, problem: 'damaged' })));
};
