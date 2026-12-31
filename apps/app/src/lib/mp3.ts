/**
 * Joins MP3 files into one, without touching the sound. Phones only keep playing on the lock screen while the page stays
 * on one file, so an audiobook in forty parts becomes one with forty chapters. The new file starts with a header that says
 * how long it is and where to find each hundredth, or players would guess both.
 */
export interface Mp3Head {
  /** Bytes of the frame, with its header. */
  size: number;
  samples: number;
  rate: number;
  kbps: number;
  /** Bytes between the header and where a Xing header would be. */
  side: number;
  /** MPEG 1, or one of the versions for low sample rates. */
  v1: boolean;
}
const KBPS_1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const KBPS_2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
const RATES = [44100, 48000, 32000];

/** One MPEG layer III frame header, or null when these bytes are not one. */
export function readHead(b: Uint8Array, i: number): Mp3Head | null {
  if (b[i] !== 0xff || (b[i + 1]! & 0xe0) !== 0xe0) return null;
  const version = (b[i + 1]! >> 3) & 3; // 3: MPEG 1, 2: MPEG 2, 0: MPEG 2.5
  if (version === 1 || ((b[i + 1]! >> 1) & 3) !== 1) return null;
  const v1 = version === 3;
  const kbps = (v1 ? KBPS_1 : KBPS_2)[b[i + 2]! >> 4];
  const base = RATES[(b[i + 2]! >> 2) & 3];
  if (!kbps || !base) return null;
  const rate = v1 ? base : version === 2 ? base / 2 : base / 4;
  const mono = b[i + 3]! >> 6 === 3;
  const pad = (b[i + 2]! >> 1) & 1;
  return { size: Math.floor(((v1 ? 144_000 : 72_000) * kbps) / rate) + pad, samples: v1 ? 1152 : 576, rate, kbps, side: v1 ? (mono ? 17 : 32) : mono ? 9 : 17, v1 };
}

const tag = (b: Uint8Array, i: number) => String.fromCharCode(...b.subarray(i, i + 4));
const EVERY = 50;

export interface Scan {
  /** The sound: from the first frame to the end of the last. */
  from: number;
  to: number;
  frames: number;
  head: Mp3Head;
  first: Uint8Array;
  /** Where every fiftieth frame starts, from `from`. */
  marks: number[];
  steady: boolean;
}

/** Walks a file frame by frame, a few megabytes in memory at a time. */
export async function scanMp3(file: Blob, window = 4_000_000): Promise<Scan | null> {
  let at = 0;
  let buf = new Uint8Array(await file.slice(0, window).arrayBuffer());
  let base = 0;
  const need = async (pos: number, n: number) => {
    if (pos < base || pos + n > base + buf.length) {
      base = pos;
      buf = new Uint8Array(await file.slice(pos, pos + window).arrayBuffer());
    }
    return buf.length - (pos - base) >= n;
  };
  // ID3 tags at the start, more than one now and then.
  while ((await need(at, 10)) && buf[at - base] === 0x49 && buf[at - base + 1] === 0x44 && buf[at - base + 2] === 0x33) {
    const [a, b, c, d] = buf.subarray(at - base + 6, at - base + 10) as unknown as [number, number, number, number];
    at += 10 + ((a & 127) << 21) + ((b & 127) << 14) + ((c & 127) << 7) + (d & 127) + (buf[at - base + 5]! & 16 ? 10 : 0);
  }
  let out: Scan | null = null;
  let lost = 0;
  while (await need(at, 4)) {
    const head = readHead(buf, at - base);
    // A frame is one only if another follows it, or the file ends: the marks can turn up in other data.
    let real = Boolean(head && (!out || head.rate === out.head.rate));
    if (real && (!out || lost)) {
      const next = at + head!.size;
      real = next + 4 > file.size || ((await need(at, head!.size + 4)) && readHead(buf, next - base)?.rate === head!.rate);
      await need(at, 4);
    }
    if (!real) {
      if (out && tag(buf, at - base).startsWith('TAG')) break;
      at++;
      if (++lost > 200_000) break;
      continue;
    }
    lost = 0;
    if (at + head!.size > file.size) break; // Cut off at the end.
    if (!out) {
      await need(at, Math.min(head!.size, 200));
      const i = at - base;
      if (/^(Xing|Info)$/.test(tag(buf, i + 4 + head!.side)) || tag(buf, i + 36) === 'VBRI') {
        at += head!.size; // The old header speaks for this part only.
        continue;
      }
      out = { from: at, to: at, frames: 0, head: head!, first: buf.slice(i, i + 4), marks: [], steady: true };
    }
    if (out.frames % EVERY === 0) out.marks.push(at - out.from);
    if (head!.kbps !== out.head.kbps) out.steady = false;
    out.frames++;
    at += head!.size;
    out.to = at;
  }
  return out;
}

/** The header frame of the whole: silent itself, it says the number of frames, the bytes, and a hundred places. */
export function xingFrame(scans: Scan[]): Uint8Array<ArrayBuffer> {
  const { head, first } = scans[0]!;
  const h = first.slice();
  h[1]! |= 1; // No checksum.
  h[2] = ((head.v1 ? 5 : 8) << 4) | (h[2]! & 0x0c); // 64 kbit/s makes it long enough for what goes in it.
  const size = readHead(h, 0)!.size;
  const out = new Uint8Array(size);
  out.set(h);
  const v = new DataView(out.buffer);
  const x = 4 + head.side;
  const frames = scans.reduce((n, s) => n + s.frames, 0);
  const bytes = size + scans.reduce((n, s) => n + s.to - s.from, 0);
  const steady = scans.every((s) => s.steady && s.head.kbps === head.kbps);
  out.set(new TextEncoder().encode(steady ? 'Info' : 'Xing'), x);
  v.setUint32(x + 4, 7);
  v.setUint32(x + 8, frames);
  v.setUint32(x + 12, bytes);
  let [s, frame0, byte0] = [0, 0, size];
  for (let i = 0; i < 100; i++) {
    const want = Math.floor((frames * i) / 100);
    while (want - frame0 >= scans[s]!.frames) {
      frame0 += scans[s]!.frames;
      byte0 += scans[s]!.to - scans[s]!.from;
      s++;
    }
    const mark = scans[s]!.marks[Math.floor((want - frame0) / EVERY)]!;
    out[x + 16 + i] = Math.min(255, Math.floor((256 * (i ? byte0 + mark : 0)) / bytes));
  }
  return out;
}

export interface Joined {
  file: Blob;
  duration: number;
  /** Where each part starts, in seconds. */
  starts: number[];
}
/** Null: a file is not an MP3. 'mixed': they were made at different sample rates, which can't go into one file. */
export async function joinMp3(files: File[]): Promise<Joined | 'mixed' | null> {
  const scans: Scan[] = [];
  for (const f of files) {
    const s = await scanMp3(f);
    if (!s) return null;
    scans.push(s);
  }
  const { rate, samples } = scans[0]!.head;
  if (scans.some((s) => s.head.rate !== rate)) return 'mixed';
  const starts: number[] = [];
  let frames = 0;
  for (const s of scans) {
    starts.push((frames * samples) / rate);
    frames += s.frames;
  }
  // Pieces of the files themselves, not copies: nothing of this size is held in memory.
  return { file: new Blob([xingFrame(scans), ...scans.map((s, i) => files[i]!.slice(s.from, s.to))], { type: 'audio/mpeg' }), duration: (frames * samples) / rate, starts };
}
