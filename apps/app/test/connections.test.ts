// @vitest-environment jsdom
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { fileHash, md5 } from '../src/lib/filehash';
import { clipsOf, clock, within } from '../src/lib/narrator';
import { parsePage, searchUrl } from '../src/lib/opds';
import { fromXPointer, toXPointer } from '../src/lib/xpointer';

const node = (b: Uint8Array) => createHash('md5').update(b).digest('hex');

describe("KOReader's fingerprint", () => {
  it('is MD5 at every length around a block', () => {
    for (const n of [0, 1, 55, 56, 63, 64, 65, 1024, 12288]) {
      const b = Uint8Array.from({ length: n }, (_, i) => (i * 31 + n) & 255);
      expect(md5(b), String(n)).toBe(node(b));
    }
  });
  it('takes 1 KB at 0, 1 KB, 4 KB, 16 KB and on, and stops at the end', async () => {
    const b = Uint8Array.from({ length: 20_000 }, (_, i) => (i * 7) & 255);
    const pieces = [0, 1024, 4096, 16384].map((at) => b.slice(at, at + 1024));
    expect(await fileHash(new Blob([b]))).toBe(node(Buffer.concat(pieces)));
  });
});

describe('places as KOReader writes them', () => {
  const doc = new DOMParser().parseFromString('<html xmlns="http://www.w3.org/1999/xhtml"><head/><body><h1>One</h1><div><p>a</p><p>b <i>c</i></p></div></body></html>', 'application/xhtml+xml');
  it('go there and back', () => {
    const p = doc.querySelectorAll('p')[1]!;
    const r = doc.createRange();
    r.setStart(p.firstChild!, 1);
    const x = toXPointer(2, r);
    expect(x).toBe('/body/DocFragment[3]/body/div/p[2].0');
    const to = fromXPointer(x!)!;
    expect([to.index, to.find(doc)]).toEqual([2, p]);
  });
  it('come as near as they can', () => {
    expect(fromXPointer('/body/DocFragment/body/div[1]/p[2]/text()[1].14')!.find(doc)).toBe(doc.querySelectorAll('p')[1]);
    expect(fromXPointer('/body/DocFragment[2]/body/div/section[4]/p.0')!.find(doc)).toBe(doc.querySelector('div'));
    expect(fromXPointer('/FictionBook/body/p')).toBeNull();
    expect(fromXPointer('12')).toBeNull();
  });
});

describe('catalogues', () => {
  const link = (rel: string, href: string, type: string, more = '') => `<link rel="${rel}" href="${href}" type="${type}" ${more}/>`;
  const acq = 'http://opds-spec.org/acquisition';
  const feed = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><title>Home</title>
    ${link('next', '/opds?offset=25', 'application/atom+xml')}${link('search', '/opds/search/{searchTerms}', 'application/atom+xml')}
    <entry><title>Dracula</title><author><name>Bram Stoker</name></author>${link(acq, '/get/mobi/1', 'application/x-mobipocket-ebook')}${link(acq, '/get/epub/1', 'application/epub+zip', 'length="1400"')}${link('http://opds-spec.org/image/thumbnail', 'thumb/1', 'image/jpeg')}</entry>
    <entry><title>For sale</title>${link(`${acq}/buy`, '/buy/2', 'application/epub+zip')}</entry>
    <entry><title>Bad</title>${link(acq, 'javascript:alert(1)', 'application/epub+zip')}</entry>
  </feed>`;
  it('picks the best file, and only what can be taken right away', () => {
    const p = parsePage(feed, 'https://c.example.com/opds/new');
    expect(p.next).toBe('https://c.example.com/opds?offset=25');
    expect(p.books.map((b) => [b.title, b.authors, b.file, b.cover])).toEqual([
      ['Dracula', 'Bram Stoker', { href: 'https://c.example.com/get/epub/1', format: 'epub', size: 1400 }, 'https://c.example.com/opds/thumb/1'],
      ['For sale', '', null, null],
      ['Bad', '', null, null],
    ]);
  });
  it('searches by template or by description', async () => {
    const p = parsePage(feed, 'https://c.example.com/opds');
    expect(await searchUrl(p.search!, 'a & b', async () => ({ url: '', body: '' }))).toBe('https://c.example.com/opds/search/a%20%26%20b');
    const body = '<OpenSearchDescription xmlns="http://a9.com/-/spec/opensearch/1.1/"><Url type="application/atom+xml" template="/s?q={searchTerms}&amp;p={startPage?}"/></OpenSearchDescription>';
    expect(await searchUrl({ href: 'https://c.example.com/os.xml', template: false }, 'sea', async (url) => ({ url, body }))).toBe('https://c.example.com/s?q=sea&p=0');
  });
  it('lists shelves, and reads the newer kind', () => {
    const nav = parsePage(`<feed xmlns="http://www.w3.org/2005/Atom"><title>T</title><entry><title>By author</title>${link('subsection', 'authors', 'application/atom+xml;profile=opds-catalog')}<content type="text">A to Z</content></entry></feed>`, 'https://c.example.com/opds/');
    expect(nav.folders).toEqual([{ title: 'By author', href: 'https://c.example.com/opds/authors', note: 'A to Z' }]);
    const two = parsePage(JSON.stringify({ metadata: { title: 'New' }, publications: [{ metadata: { title: { en: 'Emma' }, author: [{ name: 'Jane Austen' }] }, links: [{ rel: acq, href: '/e.epub', type: 'application/epub+zip', properties: { size: 9 } }] }] }), 'https://c.example.com/v2');
    expect(two.books[0]).toMatchObject({ title: 'Emma', authors: 'Jane Austen', file: { href: 'https://c.example.com/e.epub', size: 9 } });
  });
});

describe("a book's own narration", () => {
  it('reads times the ways SMIL writes them', () => {
    expect(['1:02:03.5', '02:03', '12.5s', '7ms', '3min', '4', null, ''].map(clock)).toEqual([3723.5, 123, 12.5, 0.007, 180, 4, null, null]);
  });
  it('ties words to seconds, with addresses from the top of the book', () => {
    expect(within('../audio/my%20voice.mp3', 'OEBPS/smil/c1.smil')).toBe('OEBPS/audio/my voice.mp3');
    const smil = new DOMParser().parseFromString('<smil xmlns="http://www.w3.org/ns/SMIL"><body><seq><par><text src="../c1.xhtml#s1"/><audio src="../a.mp3" clipBegin="0s" clipEnd="1.5s"/></par><par><text src="../c1.xhtml#s2"/></par></seq></body></smil>', 'application/xml');
    expect(clipsOf(smil, 'OEBPS/smil/c1.smil')).toEqual([{ text: 'OEBPS/c1.xhtml#s1', audio: 'OEBPS/a.mp3', begin: 0, end: 1.5 }]);
  });
});
