// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { hits, letters, settle } from '../src/lib/findwords';
import { bookFor, clipId, readClippings, readNotebook } from '../src/lib/kindle';

const entry = (head: string, info: string, body: string) => `${head}\r\n- ${info}\r\n\r\n${body}\r\n==========\r\n`;
const walden = 'Walden (Henry David Thoreau)';

describe('My Clippings.txt', () => {
  it('joins notes to their highlight, drops bookmarks and limits, and keeps the last version of a highlight', () => {
    const [book, second] = readClippings(
      '\uFEFF' +
        entry(walden, 'Your Highlight on page 7 | Location 100-101 | Added on Friday, 1 March 2019 10:00:00', 'I went to the woods') +
        entry('\uFEFF' + walden, 'Your Highlight on page 7 | Location 100-103 | Added on Friday, 1 March 2019 10:01:00', 'I went to the woods because I wished') +
        entry(walden, 'Your Note on page 7 | Location 103 | Added on Friday, 1 March 2019 10:02:00', 'Why he left') +
        entry(walden, 'Your Bookmark on page 8 | Location 120 | Added on Friday, 1 March 2019 10:03:00', '') +
        entry(walden, 'Your Highlight on page 9 | Location 130-131 | Added on Friday, 1 March 2019 10:04:00', '<You have reached the clipping limit for this item>') +
        entry('It (Film) (King, Stephen)', 'Your Highlight on page 12 | Added on Friday, 1 March 2019 10:05:00', 'We all float'),
    );
    expect(book).toMatchObject({ title: 'Walden', authors: 'Henry David Thoreau' });
    expect(book!.clips).toHaveLength(1);
    expect(book!.clips[0]).toMatchObject({ quote: 'I went to the woods because I wished', note: 'Why he left', at: 100 });
    expect(book!.clips[0]!.date).toMatch(/^2019-0[23]-/);
    expect(second).toMatchObject({ title: 'It (Film)', authors: 'King, Stephen', clips: [{ quote: 'We all float', at: 12 }] });
  });

  it.each([
    ['Ihre Markierung bei Position 10-12 | Hinzugefügt am Freitag, 1. März 2019', 'Ihre Notiz bei Position 12 | Hinzugefügt am Freitag, 1. März 2019'],
    ['Votre surlignement à l’emplacement 10-12 | Ajouté le vendredi 1 mars 2019', 'Votre note à l’emplacement 12 | Ajouté le vendredi 1 mars 2019'],
    ['Tu subrayado en la posición 10-12 | Añadido el viernes', 'Tu nota en la posición 12 | Añadido el viernes'],
    ['位置No. 10-12のハイライト | 作成日: 2019年3月1日', '位置No. 12のメモ | 作成日: 2019年3月1日'],
    ['您在位置 #10-12的标注 | 添加于 2019年3月1日', '您在位置 #12的笔记 | 添加于 2019年3月1日'],
  ])('reads other languages: %s', (mark, note) => {
    expect(readClippings(entry(walden, mark, 'Words') + entry(walden, note, 'Mine'))).toMatchObject([{ clips: [{ quote: 'Words', note: 'Mine', at: 10, date: null }] }]);
  });

  it('finds nothing in other text', () => expect(readClippings('Shopping\n- milk\n\n- eggs')).toEqual([]));
});

describe('notebook export', () => {
  const page = (inner: string) => `<html><body><div class="bookTitle">Walden</div><div class="authors">Thoreau, Henry</div>${inner}</body></html>`;
  it('reads colours, places and notes, also when headings are closed with the wrong tag', () => {
    const mark = (c: string, at: number) => `<span class="highlight_${c}">${c}</span>) - Page 3 &middot; Location ${at}`;
    for (const close of ['</div>', '</h3>'])
      expect(
        readNotebook(page(`<div class="sectionHeading">One</div><h3 class="noteHeading">Highlight (${mark('orange', 55)}${close}<div class="noteText">Two  words</div><h3 class="noteHeading">Note - Page 3 &middot; Location 55${close}<div class="noteText">Mine</div><h3 class="noteHeading">Highlight (${mark('blue', 80)}${close}<div class="noteText">More</div>`)),
      ).toMatchObject([{ title: 'Walden', authors: 'Thoreau, Henry', clips: [{ quote: 'Two words', note: 'Mine', color: 'pink', at: 55 }, { quote: 'More', note: '', color: 'blue', at: 80 }] }]);
  });
});

describe('placing', () => {
  const lib = [
    { id: 1, title: 'It', authors: 'Stephen King' },
    { id: 2, title: 'It', authors: 'Alexa Chung' },
    { id: 3, title: 'The Time Machine: An Invention', authors: 'H. G. Wells' },
    { id: 4, title: 'Émile', authors: '' },
  ];
  it('matches the book by title, then author', () => {
    const id = (title: string, authors: string) => bookFor({ title, authors }, lib)?.id;
    expect(id('It', 'King, Stephen')).toBe(1);
    expect(id('It', 'Chung, Alexa')).toBe(2);
    expect(id('It', 'Somebody Else')).toBeUndefined();
    expect(id('Time Machine (Penguin Classics)', 'Wells, H. G.')).toBe(3);
    expect(id('Emile', 'Rousseau')).toBe(4);
    expect(id('Items', 'Stephen King')).toBeUndefined();
  });

  it('compares letters only and knows where they were', () => {
    const { flat, at } = letters('“Don’t—stop,” she said.');
    expect(flat).toBe('dontstopshesaid');
    expect(at[4]).toBe(7);
    expect(at).toHaveLength(flat.length);
    expect(letters('İx').at).toHaveLength(letters('İx').flat.length);
  });

  it('finds a long quote whose middle differs, never an unrelated one', () => {
    const start = 'abcdefghijklmnopqrstuvwxyz0123456789';
    const end = '9876543210zyxwvutsrqponmlkjihgfedcba';
    const flat = `xx${start}thecolourofthesea${end}yy`;
    expect(hits(flat, `${start}thecolorofthesea${end}`)).toEqual([[2, flat.length - 2]]);
    expect(hits(flat, `${start}thecolorofthesea${start}`)).toEqual([]);
  });

  it('puts a short quote where the order says', () => {
    expect(settle([{ at: 10, hits: [100] }, { at: 20, hits: [5, 210, 900] }, { at: 30, hits: [300] }, { at: 40, hits: [] }])).toEqual([100, 210, 300, null]);
  });

  it('makes the same id for the same highlight, and another for another reader', async () => {
    const a = await clipId('u', 'b', { quote: 'q' });
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(await clipId('u', 'b', { quote: 'q' })).toBe(a);
    expect(await clipId('v', 'b', { quote: 'q' })).not.toBe(a);
  });
});
