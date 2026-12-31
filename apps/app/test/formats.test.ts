import { strToU8, zipSync } from 'fflate';
import { describe, expect, it, vi } from 'vitest';
vi.hoisted(() => {
  Object.assign(globalThis, { matchMedia: () => ({ matches: false, addEventListener() {} }), localStorage: { getItem: () => null, setItem() {}, removeItem() {} } });
});
import { nextInSeries, statusOf, type Book } from '../src/lib/books';
import { comicPages, readComicInfo } from '../src/lib/comic';
import { inspectBook } from '../src/lib/inspect';
import { openZip, zipProblem } from '../src/lib/zipcheck';

const names = (list: string[]) => new Blob([zipSync(Object.fromEntries(list.map((n) => [n, strToU8('x')])))]);

describe('comics', () => {
  it('orders pages as a person counts, and skips the rest', async () => {
    const zip = await openZip(names(['p10.jpg', 'p2.JPG', 'p1.png', '__MACOSX/._p1.png', '.hidden.jpg', 'ComicInfo.xml']));
    expect(comicPages(zip.entries!).map((e) => e.filename)).toEqual(['p1.png', 'p2.JPG', 'p10.jpg']);
    expect(zipProblem(zip.entries)).toBeNull();
  });
  it('reads ComicInfo.xml', () => {
    expect(readComicInfo('<ComicInfo><Title>A &amp;lt; B</Title><Series>S</Series><Number>1.5</Number><Writer>X, Y</Writer><Penciller>Y</Penciller><Manga>YesAndRightToLeft</Manga></ComicInfo>')).toEqual({ title: 'A &lt; B', authors: 'X, Y', series: 'S', number: 1.5, language: '', rtl: true });
    expect(readComicInfo('').number).toBeNull();
  });
});

describe('files we refuse say why', () => {
  const kindle = (encryption: number) => {
    const b = new Uint8Array(200);
    b.set(strToU8('BOOKMOBI'), 60);
    new DataView(b.buffer).setUint32(78, 100);
    new DataView(b.buffer).setUint16(112, encryption);
    return b;
  };
  it.each([
    ['a CBR', strToU8('Rar!\x1a\x07'), /CBZ/],
    ['a protected Kindle book', kindle(2), /Kindle DRM/],
    ['KFX', strToU8('CONT\x02\x00'), /KFX/],
    ['something else', strToU8('hello'), /not a book file/],
  ])('%s', async (_, bytes, reason) => {
    const r = await inspectBook(new File([bytes as BlobPart], 'x'));
    expect(r.ok ? '' : r.reason).toMatch(reason);
  });
});

describe('status and series', () => {
  it('follows the position until the reader says otherwise', () => {
    expect([null, 0, 0.4, 1].map((progress) => statusOf({ progress }))).toEqual(['to_read', 'to_read', 'reading', 'finished']);
    expect(statusOf({ progress: 0.9, readingStatus: 'finished' })).toBe('finished');
  });
  it('finds the next book in a series', () => {
    const b = (id: string, series: string | null, seriesIndex: number | null) => ({ id, series, seriesIndex }) as Book;
    const all = [b('a', 'Nemo', 1), b('c', 'nemo ', 3), b('b', 'Nemo', 2.5), b('x', 'Other', 2), b('n', 'Nemo', null)];
    expect(nextInSeries(all[0]!, all)?.id).toBe('b');
    expect(nextInSeries(all[1]!, all)).toBeNull();
    expect(nextInSeries(b('q', null, 1), all)).toBeNull();
  });
});
