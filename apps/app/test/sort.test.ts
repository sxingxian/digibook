import { describe, expect, it, vi } from 'vitest';
vi.hoisted(() => {
  Object.assign(globalThis, { matchMedia: () => ({ matches: false, addEventListener() {} }), localStorage: { getItem: () => null, setItem() {}, removeItem() {} } });
});
import type { Book } from '../src/lib/books';
import { sortBooks } from '../src/lib/sort';

const b = (title: string, authors: string, createdAt: string, readAt: string | null, progress: number | null) => ({ id: title, title, authors, createdAt, readAt, progress }) as Book;
const books = [b('The Time Machine', 'Wells', '2026-01-03', '2026-02-01', 0.7), b('Zadig', '', '2026-01-02', null, null), b('Volume 10', 'Abe', '2026-01-01', '2026-03-01', 1), b('Volume 9', 'Abe', '2026-01-04', null, 0.2)];
const names = (s: Parameters<typeof sortBooks>[1]) => sortBooks(books, s).map((x) => x.title);

describe('sorting the library', () => {
  it('puts the last book read first, then new books by date', () => expect(names('read')).toEqual(['Volume 10', 'The Time Machine', 'Volume 9', 'Zadig']));
  it('files titles without "The" and counts numbers', () => expect(names('title')).toEqual(['The Time Machine', 'Volume 9', 'Volume 10', 'Zadig']));
  it('puts books without an author last', () => expect(names('author')).toEqual(['Volume 9', 'Volume 10', 'The Time Machine', 'Zadig']));
  it('puts finished books last when sorting by nearly finished', () => expect(names('nearly')).toEqual(['The Time Machine', 'Volume 9', 'Zadig', 'Volume 10']));
});
