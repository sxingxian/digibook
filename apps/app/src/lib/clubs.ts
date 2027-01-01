import { api } from '@digibook/ui';
import { useCallback, useEffect, useRef, useState } from 'react';

export interface Person {
  id: string;
  name: string;
  /** The furthest they have been, 0 to 1. */
  progress: number;
  you: boolean;
}
export interface Club {
  id: string;
  title: string;
  authors: string;
  bookId: string | null;
  members: Person[];
}
export interface ClubNote {
  id: string;
  by: string;
  parentId: string | null;
  quote: string;
  note: string;
  label: string;
  progress: number;
  createdAt: string;
}
export interface ClubPage extends Club {
  organiser: boolean;
  /** Only what the reader has reached. The rest stays on the server. */
  notes: ClubNote[];
  ahead: number;
  /** How far the next hidden one is. */
  next: number | null;
}
export const MAX_QUOTE = 400;
export const listClubs = () => api<{ clubs: Club[] }>('/clubs').then((r) => r.clubs);
export const getClub = (id: string) => api<ClubPage>(`/clubs/${id}`);
export const startClub = (bookId: string, name?: string) => api<{ id: string; code: string }>('/clubs', { method: 'POST', body: { bookId, name } });
export const lookAt = (code: string) => api<{ id: string; title: string; authors: string; from: string; people: { id: string; name: string }[]; joined: boolean }>('/clubs/look', { method: 'POST', body: { code } });
export const joinClub = (code: string, bookId: string | null, name?: string) => api<{ id: string }>('/clubs/join', { method: 'POST', body: { code, bookId, name } });
export const newLink = (id: string) => api<{ code: string }>(`/clubs/${id}/link`, { method: 'POST', body: {} });
export const pickCopy = (id: string, bookId: string) => api(`/clubs/${id}/book`, { method: 'PUT', body: { bookId } });
export const shareNote = (id: string, n: { quote?: string; note?: string; label?: string; progress?: number; parentId?: string }) => api(`/clubs/${id}/notes`, { method: 'POST', body: { id: crypto.randomUUID(), ...n } });
export const unshare = (id: string, note: string) => api(`/clubs/${id}/notes/${note}`, { method: 'DELETE' });
export const report = (id: string, note: string) => api(`/clubs/${id}/notes/${note}/report`, { method: 'POST', body: {} });
export const dropMember = (id: string, user: string) => api(`/clubs/${id}/members/${user}`, { method: 'DELETE' });
export const endClub = (id: string) => api(`/clubs/${id}`, { method: 'DELETE' });
/** The code is after the #, which browsers never send: it stays out of every server log on the way. */
export const linkOf = (code: string) => `${location.origin}/join#${code}`;

/** A quote short enough for a club, cut at a word. */
export const cutQuote = (s: string) => (s.length <= MAX_QUOTE ? s : `${s.slice(0, MAX_QUOTE - 1).replace(/\s+\S*$/, '')}…`);
/** Most recent first. Answers are shown under their note. */
export const threads = (c: ClubPage) => c.notes.filter((n) => !n.parentId).toReversed();
export const repliesTo = (c: ClubPage, id: string) => c.notes.filter((n) => n.parentId === id);

const days = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
export function ago(at: string, now = new Date()): string {
  const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const n = Math.round((midnight(new Date(at)) - midnight(now)) / 86400_000);
  const said = n > -14 ? days.format(Math.min(0, n), 'day') : new Date(at).toLocaleDateString('en', { day: 'numeric', month: 'short', year: 'numeric' });
  return said[0]!.toUpperCase() + said.slice(1);
}

const SAVED = 12_000; // A place is saved within ten seconds (lib/progress).
/** The club reading this book, kept up to date as the reader gets further. shortcut: the first one, when several read the same copy. */
export function useClub(bookId: string, on: boolean | undefined, at: number | undefined) {
  const [club, setClub] = useState<ClubPage | null>(null);
  const id = useRef<string | null>(null);
  const load = useCallback(async () => {
    id.current ??= (await listClubs()).find((c) => c.bookId === bookId)?.id ?? null;
    if (id.current) setClub(await getClub(id.current));
  }, [bookId]);
  useEffect(() => void (on && load().catch(() => {})), [on, load]);
  const reached = club?.next != null && at !== undefined && at >= club.next;
  useEffect(() => {
    if (!reached) return;
    const t = setTimeout(() => void load().catch(() => {}), SAVED);
    return () => clearTimeout(t);
  }, [reached, club?.next, load]);
  return { club, reload: load };
}
