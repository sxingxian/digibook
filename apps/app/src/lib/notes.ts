import { api, ApiError } from '@digibook/ui';
import type { Note, NoteColor } from './library';
import { transact, NOTES } from './offline';

/**
 * Bookmarks, highlights and notes. Every change is written to this device first, then sent, so nothing made without a
 * connection is lost and a book kept offline still shows its highlights. Like the line you left (lib/place), the copy
 * stays on the device until the reader signs out.
 */
export type Op = { op: string } & ({ type: 'add'; note: Note } | { type: 'update'; id: string; patch: { color?: NoteColor; note?: string } } | { type: 'delete'; id: string });
export interface NotesRecord {
  bookId: string;
  userId: string;
  notes: Note[];
  /** Changes the server hasn't confirmed, oldest first. */
  ops: Op[];
}

/** The server's list with this device's unsent changes on top. */
export function applyOps(notes: Note[], ops: Op[]): Note[] {
  for (const o of ops) {
    if (o.type === 'add') notes = [...notes.filter((n) => n.id !== o.note.id), o.note];
    else if (o.type === 'update') notes = notes.map((n) => (n.id === o.id ? { ...n, ...o.patch } : n));
    else notes = notes.filter((n) => n.id !== o.id);
  }
  return notes;
}

const reader = (): string => {
  try {
    return (JSON.parse(localStorage.getItem('db-me') ?? 'null') as { id: string } | null)?.id ?? '';
  } catch {
    return '';
  }
};

const read = (bookId: string) =>
  transact<NotesRecord | undefined>(NOTES, 'readonly', (s) => s.get(bookId)).then((r) => (r && r.userId === reader() ? r : null));

/** Reads and writes one book's record in a single transaction, so two tabs can't undo each other's changes. */
function change(bookId: string, fn: (r: NotesRecord) => NotesRecord): Promise<unknown> {
  return transact(NOTES, 'readwrite', (s) => {
    const req = s.get(bookId) as IDBRequest<NotesRecord | undefined>;
    req.onsuccess = () => {
      const userId = reader();
      const old = req.result;
      s.put(fn(old && old.userId === userId ? old : { bookId, userId, notes: [], ops: [] }));
    };
    return req;
  });
}

function send(o: Op): Promise<unknown> {
  if (o.type === 'delete') return api(`/notes/${o.id}`, { method: 'DELETE' });
  if (o.type === 'update') return api(`/notes/${o.id}`, { method: 'PATCH', body: o.patch });
  const { createdAt: _at, ...body } = o.note;
  return api('/notes', { method: 'POST', body });
}

/** No answer, a fault on our side, signed out, or too many at once: worth sending again. Anything else is a final no. */
export const later = (err: unknown) => !(err instanceof ApiError) || err.status === 0 || err.status >= 500 || err.status === 401 || err.status === 429;

async function flushBook(bookId: string, refused: Map<string, unknown>): Promise<boolean> {
  for (;;) {
    const o = (await read(bookId))?.ops[0];
    if (!o) return true;
    try {
      await send(o);
    } catch (err) {
      if (later(err)) return false;
      refused.set(o.op, err);
    }
    await change(bookId, (r) => ({ ...r, ops: r.ops.filter((x) => x.op !== o.op) }));
  }
}

let line: Promise<unknown> = Promise.resolve();
/** Sends what is waiting, one flush at a time, in the order it was made. Resolves to the changes the server refused. */
export function flushNotes(bookId?: string): Promise<Map<string, unknown>> {
  const run = async () => {
    const refused = new Map<string, unknown>();
    const ids = bookId ? [bookId] : (await transact<NotesRecord[]>(NOTES, 'readonly', (s) => s.getAll())).filter((r) => r.userId === reader() && r.ops.length).map((r) => r.bookId);
    for (const id of ids) if (!(await flushBook(id, refused))) break;
    return refused;
  };
  const next = line.then(run);
  line = next.catch(() => {});
  return next;
}

/** Rejects only when the server refused the change, or when it could be neither kept nor sent. */
async function write(bookId: string, o: Op): Promise<void> {
  const kept = await change(bookId, (r) => ({ ...r, notes: applyOps(r.notes, [o]), ops: [...r.ops, o] })).then(
    () => true,
    () => false, // This browser keeps nothing (private window): send it straight away instead.
  );
  if (!kept) return void (await send(o));
  if (!navigator.onLine) return;
  const refused = await flushNotes(bookId).catch(() => null);
  if (refused?.has(o.op)) throw refused.get(o.op);
}

const op = () => ({ op: crypto.randomUUID() });

export async function listNotes(bookId: string): Promise<Note[]> {
  if ((await read(bookId).catch(() => null))?.ops.length) await flushNotes(bookId).catch(() => null);
  try {
    const { notes } = await api<{ notes: Note[] }>(`/notes?book=${bookId}`);
    const ops = (await read(bookId).catch(() => null))?.ops ?? [];
    void change(bookId, (r) => ({ ...r, notes: applyOps(notes, r.ops) })).catch(() => {});
    return applyOps(notes, ops);
  } catch (err) {
    const kept = later(err) ? await read(bookId).catch(() => null) : null;
    if (kept) return kept.notes;
    throw err;
  }
}

export async function addNote(n: Omit<Note, 'id' | 'createdAt' | 'color'> & { color?: NoteColor | null }): Promise<Note> {
  // The id is made here, so a change sent twice (the answer got lost) is still one note.
  const note: Note = { ...n, color: n.color ?? null, id: crypto.randomUUID(), createdAt: new Date().toISOString() };
  await write(n.bookId, { ...op(), type: 'add', note });
  return note;
}
export const updateNote = (n: Pick<Note, 'id' | 'bookId'>, patch: { color?: NoteColor; note?: string }) => write(n.bookId, { ...op(), type: 'update', id: n.id, patch });
export const deleteNote = (n: Pick<Note, 'id' | 'bookId'>) => write(n.bookId, { ...op(), type: 'delete', id: n.id });

/** The book is gone from the library. */
export const removeNotes = (bookId: string) => transact(NOTES, 'readwrite', (s) => s.delete(bookId)).then(() => undefined);
