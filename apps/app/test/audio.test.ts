import { describe, expect, it } from 'vitest';
import { inOrder, nameParts, partNames, sameChapter, tidyChapters } from '../src/lib/audio';
import { joinMp3, readHead, scanMp3 } from '../src/lib/mp3';
import { placeQuery, readPlace, swapFrom } from '../src/lib/swap';

/** MPEG 1 layer III, 128 kbit/s, stereo: 417 bytes, 1152 samples. */
const frame = (b2 = 0x90) => {
  const f = new Uint8Array(b2 === 0x90 ? 417 : 384);
  f.set([0xff, 0xfb, b2, 0x00]);
  return f;
};
const id3 = (n: number) => {
  const t = new Uint8Array(10 + n).fill(0xff, 10); // Full of bytes that look like the start of a frame.
  t.set([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, n >> 7, n & 127]);
  return t;
};
const info = () => {
  const f = frame();
  f.set(new TextEncoder().encode('Info'), 36);
  return f;
};
const file = (...p: Uint8Array[]) => new File(p as Uint8Array<ArrayBuffer>[], 'a.mp3');
const frames = (n: number, b2?: number) => Array.from({ length: n }, () => frame(b2));

describe('joining MP3 parts', () => {
  it('drops tags and old headers and keeps the sound', async () => {
    const tail = new Uint8Array(128);
    tail.set([0x54, 0x41, 0x47]);
    const s = await scanMp3(file(id3(300), info(), ...frames(100), tail), 1000);
    expect(s).toMatchObject({ frames: 100, from: 310 + 417, to: 310 + 417 * 101, steady: true });
  });
  it('writes one header for the whole', async () => {
    const j = await joinMp3([file(id3(20), ...frames(100)), file(info(), ...frames(300))]);
    if (!j || j === 'mixed') throw new Error();
    expect(j.duration).toBeCloseTo((400 * 1152) / 44100);
    expect(j.starts).toEqual([0, (100 * 1152) / 44100]);
    const b = new Uint8Array(await j.file.arrayBuffer());
    const v = new DataView(b.buffer);
    const head = readHead(b, 0)!;
    expect(new TextDecoder().decode(b.subarray(36, 40))).toBe('Info');
    expect(v.getUint32(44)).toBe(400);
    expect(v.getUint32(48)).toBe(b.length);
    expect(b.length).toBe(head.size + 400 * 417);
    expect(readHead(b, head.size)!.size).toBe(417);
    expect(b[52 + 50]).toBeGreaterThan(120); // Half way in time is half way in the file.
    expect(b[52 + 50]).toBeLessThan(130);
  });
  it('refuses mixed sample rates and other files', async () => {
    expect(await joinMp3([file(...frames(5)), file(...frames(5, 0x94))])).toBe('mixed');
    expect(await joinMp3([file(new Uint8Array(5000).fill(7))])).toBeNull();
  });
});

describe('chapters', () => {
  it('orders parts by track, or by name', () => {
    const p = (name: string, track: number | null, disk: number | null = null) => ({ name, track, disk });
    expect(inOrder([p('b', 1, 2), p('a', 2, 1), p('c', 1, 1)]).map((x) => x.name)).toEqual(['c', 'a', 'b']);
    expect(inOrder([p('part 10', 1), p('part 2', 1)]).map((x) => x.name)).toEqual(['part 2', 'part 10']);
  });
  it('names parts', () => {
    expect(partNames([{ name: 'Moby Dick 01.mp3' }, { name: 'Moby Dick 02.mp3' }])).toEqual(['Part 1', 'Part 2']);
    expect(partNames([{ name: '01 - Loomings.mp3' }, { name: '02 - The Carpet-Bag.mp3' }])).toEqual(['Loomings', 'The Carpet-Bag']);
    expect(partNames([{ name: 'x', title: 'One' }, { name: 'y', title: 'Two' }])).toEqual(['One', 'Two']);
  });
  it('always has one from the start', () => {
    expect(tidyChapters([], 10, 'Book')).toEqual([{ title: 'Book', start: 0 }]);
    expect(tidyChapters([{ title: ' ', start: 60 }, { title: 'Late', start: 900 }], 100, 'B')).toEqual([{ title: 'Opening', start: 0 }, { title: 'Part 1', start: 60 }]);
  });
  it('finds the same chapter in the ebook', () => {
    expect(nameParts('Chapter IV. The Sea')).toEqual({ number: 4, name: 'the sea' });
    expect(nameParts('I am here').number).toBeNull();
    const ebook = ['Cover', 'Chapter 1: Loomings', 'II. The Carpet-Bag', 'Chapter 3', 'Epilogue'];
    expect(sameChapter('01 - Loomings', ebook)).toBe(1);
    expect(sameChapter('The Carpet-Bag', ebook)).toBe(2);
    expect(sameChapter('Chapter Three', ebook)).toBe(3);
    expect(sameChapter('Chapter 9', ebook)).toBe(-1);
    expect(sameChapter('Chapter 1', ['Chapter 1', 'Chapter 1'])).toBe(-1);
  });
  it('carries a place across', () => {
    const at = swapFrom([{ label: 'A', start: 0.1 }, { label: 'B & C', start: 0.5 }], 0.75);
    expect(at).toEqual({ chapter: 'B & C', within: 0.5, of: 0.75 });
    expect(readPlace(`?${placeQuery(at)}`)).toEqual(at);
    expect(readPlace('?chapter=x')).toBeNull();
    expect(readPlace('?of=9&in=-1')).toEqual({ chapter: '', within: 0, of: 1 });
  });
});
