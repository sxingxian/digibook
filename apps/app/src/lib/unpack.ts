import type { Unpacked } from './unpack.worker';

/** Unpacks away from the page, so it stays responsive, and a file that hangs the unpacker can be stopped. */
export function unpackComic(file: File, max: number): Promise<Unpacked> {
  const worker = new Worker(new URL('./unpack.worker.ts', import.meta.url), { type: 'module' });
  return new Promise<Unpacked>((done) => {
    const damaged = () => done({ ok: false, problem: 'damaged' });
    setTimeout(damaged, 180_000);
    worker.onmessage = (e: MessageEvent<Unpacked>) => done(e.data);
    worker.onerror = damaged;
    worker.postMessage({ file, max });
  }).finally(() => worker.terminate());
}
