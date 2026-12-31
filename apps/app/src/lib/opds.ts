import { getFeed, getOpenSearch, isOPDSCatalog, REL } from 'foliate-js/opds.js';
import type { Format } from './formats';

/** A page of an OPDS catalogue, as the Catalogue screen shows it. Every address is absolute. */
export interface Entry {
  key: string;
  title: string;
  authors: string;
  cover: string | null;
  /** The best file there is, or null when digibook reads none of them. */
  file: { href: string; format: Format; size: number | null } | null;
}
export interface Page {
  title: string;
  folders: { title: string; href: string; note: string }[];
  books: Entry[];
  next: string | null;
  search: { href: string; template: boolean } | null;
}

// Best first: EPUB keeps the most of a book, and a comic's own pictures beat a PDF of them.
const TYPES: [Format, RegExp][] = [
  ['epub', /^application\/epub\+zip/],
  ['cbz', /comicbook\+zip|x-cbz/],
  ['azw3', /x-mobi8-ebook|azw3/],
  ['mobi', /x-mobipocket-ebook/],
  ['fb2', /fictionbook|x-fb2|text\/fb2/],
  ['pdf', /^application\/pdf/],
];

const text = (v: unknown): string => (typeof v === 'string' ? v : v && typeof v === 'object' ? String(Object.values(v)[0] ?? '') : '');
const list = <T>(v: T | T[] | null | undefined): T[] => (Array.isArray(v) ? v : v ? [v] : []);
const people = (v: unknown) => list(v).map((p) => text(typeof p === 'object' && p && 'name' in p ? (p as { name: unknown }).name : p).trim()).filter(Boolean).join(', ');
const rels = (l: OpdsLink) => list(l.rel);

export function parsePage(body: string, base: string): Page {
  const abs = (href: string | null | undefined) => {
    try {
      const u = new URL(href ?? '', base);
      return href && /^https?:$/.test(u.protocol) ? u.href : null;
    } catch {
      return null;
    }
  };
  let feed: OpdsFeed;
  const sizes = new Map<string, number>(); // foliate leaves these out.
  if (/^\s*\{/.test(body)) feed = JSON.parse(body) as OpdsFeed;
  else {
    const doc = new DOMParser().parseFromString(body.trim(), 'application/xml');
    if (doc.querySelector('parsererror') || doc.documentElement.localName !== 'feed') throw new Error('This page of the catalogue can’t be read.');
    feed = getFeed(doc);
    for (const l of doc.getElementsByTagNameNS('*', 'link')) if (Number(l.getAttribute('length')) > 0) sizes.set(l.getAttribute('href') ?? '', Number(l.getAttribute('length')));
  }
  const folders: Page['folders'] = [];
  const books: Entry[] = [];
  for (const part of [feed, ...(feed.groups ?? [])]) {
    for (const n of part.navigation ?? []) {
      const href = abs(n.href);
      const summary = Object.getOwnPropertySymbols(n).map((s) => (n as unknown as Record<symbol, unknown>)[s]).find((x) => typeof x === 'string');
      if (href && n.title) folders.push({ title: n.title.trim(), href, note: String(summary ?? '').trim().slice(0, 140) });
    }
    for (const p of part.publications ?? []) {
      // Buying and borrowing need the shop's own site. Only what can be taken right away counts.
      const free = (p.links ?? []).filter((l) => rels(l).some((r) => r === REL.ACQ || r === `${REL.ACQ}/open-access`));
      let file: Entry['file'] = null;
      for (const [format, type] of TYPES) {
        const l = free.find((l) => type.test(l.type ?? ''));
        const href = l && abs(l.href);
        if (href) {
          file = { href, format, size: sizes.get(l.href ?? '') ?? (Number(l.properties?.size) || null) };
          break;
        }
      }
      const pictures = p.images ?? [];
      const thumb = pictures.find((l) => rels(l).some((r) => REL.THUMBNAIL.includes(r))) ?? pictures.at(-1);
      books.push({ key: `${books.length}|${file?.href ?? ''}`, title: text(p.metadata?.title).trim() || 'Untitled', authors: people(p.metadata?.author), cover: abs(thumb?.href), file });
    }
  }
  const links = feed.links ?? [];
  const search = links.find((l) => rels(l).includes('search'));
  const template = Boolean(search && (search.href?.includes('{') || isOPDSCatalog(search.type ?? '')));
  // A template's braces would not survive being made absolute.
  const searchHref = search?.href ? (template ? new URL(search.href.replace(/\{.*$/, ''), base).href + (/\{.*$/.exec(search.href)?.[0] ?? '') : abs(search.href)) : null;
  return {
    title: text(feed.metadata?.title).trim(),
    folders,
    books,
    next: abs(links.find((l) => rels(l).includes('next'))?.href),
    search: searchHref ? { href: searchHref, template } : null,
  };
}

/** The address to ask for these words. `load` gets the search's own description when there is one. */
export async function searchUrl(search: NonNullable<Page['search']>, q: string, load: (href: string) => Promise<{ url: string; body: string }>): Promise<string> {
  const words = encodeURIComponent(q);
  if (search.template) {
    if (search.href.includes('{searchTerms}')) return search.href.replace('{searchTerms}', words).replace(/\{[^}]*\}/g, '');
    return search.href.replace(/\{([?&])([^}]*)\}/g, (_, sign: string, names: string) => `${sign}${names.split(',').includes('query') ? 'query' : names.split(',')[0]}=${words}`);
  }
  const { url, body } = await load(search.href);
  const found = getOpenSearch(new DOMParser().parseFromString(body.trim(), 'application/xml'));
  return new URL(found.search(new Map([[null, new Map([['searchTerms', q]])]])), url).href;
}
