import { api } from '@digibook/ui';
import { uploadBook } from './books';
import type { Format } from './formats';
import { inspectBook } from './inspect';

/** A book an author published. */
export interface Edition {
  id: string;
  title: string;
  authors: string;
  format: Format;
  sizeBytes: number;
  hasCover: boolean;
  open: boolean;
  takenDown: boolean;
  /** Links, and how many of them were used. */
  made: number;
  claimed: number;
}
export interface Offer {
  id: string;
  title: string;
  authors: string;
  format: Format;
  /** A data: address. */
  cover: string | null;
  /** In the reader's library already. */
  bookId: string | null;
}
export const MAX_BATCH = 500;
export const listEditions = () => api<{ books: Edition[]; used: number; max: number }>('/published');
export const setOpen = (id: string, open: boolean) => api(`/published/${id}`, { method: 'PATCH', body: { open } });
export const removeEdition = (id: string) => api(`/published/${id}`, { method: 'DELETE' });
export const makeLinks = (id: string, count: number) => api<{ codes: string[] }>(`/published/${id}/links`, { method: 'POST', body: { count } }).then((r) => r.codes);
export async function unusedLinks(id: string): Promise<string[]> {
  const all: string[] = [];
  let after: string | null = '';
  while (after !== null) {
    const page: { codes: string[]; next: string | null } = await api(`/published/${id}/links${after && `?after=${after}`}`);
    all.push(...page.codes);
    after = page.next;
  }
  return all;
}
export const lookAtOffer = (code: string) => api<Offer>('/claims/look', { method: 'POST', body: { code } });
export const claim = (code: string) => api<{ id: string }>('/claims', { method: 'POST', body: { code } });

/** One link a line, which shops and spreadsheets both take. The code is after the #, so it reaches no server log. */
export const linksText = (codes: string[]) => codes.map((c) => `${location.origin}/claim#${c}\n`).join('');
export function saveLinks(title: string, codes: string[]) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([linksText(codes)], { type: 'text/plain' }));
  a.download = `${title.replace(/[^\p{L}\p{N}]+/gu, ' ').trim().slice(0, 60) || 'Book'} links.txt`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

/** Checks a book as any upload is, and puts it up. With an id it becomes that book's new version. */
export async function publish(file: File, id: string | null, onProgress: (f: number) => void): Promise<void> {
  const r = await inspectBook(file);
  if (!r.ok) throw new Error(r.reason);
  if (r.audio) throw new Error('Audiobooks can not be published yet.');
  await uploadBook(r.file ?? file, r, null, onProgress, { id });
}
