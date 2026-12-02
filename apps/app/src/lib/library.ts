import { api } from '@digibook/ui';

/** Bookmarks, highlights and notes, collections, plan and billing, cloud voices: the API calls behind those screens. */

export type NoteColor = 'yellow' | 'green' | 'blue' | 'pink';
export const NOTE_COLORS: Record<NoteColor, string> = { yellow: '#F7D154', green: '#7BD389', blue: '#7FB2F0', pink: '#F29BB8' };

export interface Note {
  id: string;
  bookId: string;
  kind: 'bookmark' | 'highlight';
  locator: string;
  color: NoteColor | null;
  quote: string;
  note: string;
  label: string;
  progress: number | null;
  createdAt: string;
}

export const listNotes = (bookId: string) => api<{ notes: Note[] }>(`/notes?book=${bookId}`).then((r) => r.notes);
export const addNote = (n: Omit<Note, 'id' | 'createdAt' | 'color'> & { color?: NoteColor | null }) => api<{ note: Note }>('/notes', { method: 'POST', body: n }).then((r) => r.note);
export const updateNote = (id: string, p: { color?: NoteColor; note?: string }) => api(`/notes/${id}`, { method: 'PATCH', body: p });
export const deleteNote = (id: string) => api(`/notes/${id}`, { method: 'DELETE' });
export const notesExportUrl = (format: 'md' | 'json', bookId?: string) => `/api/notes/export?format=${format}${bookId ? `&book=${bookId}` : ''}`;

export interface Collection {
  id: string;
  name: string;
  bookIds: string[];
}
export const listCollections = () => api<{ collections: Collection[] }>('/collections').then((r) => r.collections);
export const createCollection = (name: string) => api<{ collection: Collection }>('/collections', { method: 'POST', body: { name } }).then((r) => r.collection);
export const renameCollection = (id: string, name: string) => api(`/collections/${id}`, { method: 'PATCH', body: { name } });
export const deleteCollection = (id: string) => api(`/collections/${id}`, { method: 'DELETE' });
export const setInCollection = (id: string, bookId: string, on: boolean) => api(`/collections/${id}/books/${bookId}`, { method: on ? 'PUT' : 'DELETE' });

export interface PlanState {
  plus: boolean;
  status: string;
  planName: string | null;
  interval: 'month' | 'year' | null;
  currentPeriodEnd: string | null;
  cancelAt: string | null;
  ttsChars: number;
  hasCustomer: boolean;
}
export interface BillingPlan {
  id: string;
  name: string;
  interval: 'month' | 'year';
  priceMinor: number;
  currency: string;
  ttsCharsMonth: number;
  available: boolean;
}
export const getBilling = () => api<{ plan: PlanState; enabled: boolean; plans: BillingPlan[] }>('/billing');
export const startCheckout = (planId: string) => api<{ url: string }>('/billing/checkout', { method: 'POST', body: { planId } });
export const openPortal = () => api<{ url: string }>('/billing/portal', { method: 'POST' });

export const price = (minor: number, currency: string) => new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(minor / 100);

export interface TtsState {
  available: boolean;
  allowed: boolean;
  used: number;
  cap: number;
  provider: string;
}
export const getTts = () => api<TtsState>('/tts');
export const listCloudVoices = (lang: string) => api<{ voices: { id: string; name: string; gender: string }[] }>(`/tts/voices?lang=${encodeURIComponent(lang)}`).then((r) => r.voices);

export interface SessionRow {
  id: string;
  userAgent: string | null;
  createdAt: string;
  updatedAt: string;
  current: boolean;
}
export const listSessions = () => api<{ sessions: SessionRow[] }>('/me/sessions').then((r) => r.sessions);
export const endSession = (id: string) => api(`/me/sessions/${id}`, { method: 'DELETE' });

/** "Safari on iPhone", from a user agent, for the sessions list. */
export function describeAgent(ua: string | null): string {
  if (!ua) return 'Unknown device';
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : 'a device';
  return `${browser} on ${os}`;
}

/** Saves a Blob as a file download. */
export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** A safe file name from a book title. */
export const fileName = (title: string, ext: string) => `${title.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').trim().slice(0, 120) || 'book'}.${ext}`;
