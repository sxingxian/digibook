import { useEffect, useRef, useState, type FormEvent } from 'react';
import { BookmarkIcon, TrashIcon } from '../icons';
import { NOTE_COLORS, notesExportUrl, type Note, type NoteColor } from '../lib/library';

/** Bookmarks, highlights and notes for one book, in reading order. Shared by both readers. */
export function NotesList({ notes, bookId, canHighlight, go, onDelete, onEdit }: { notes: Note[]; bookId: string; canHighlight: boolean; go: (n: Note) => void; onDelete: (n: Note) => void; onEdit: (n: Note) => void }) {
  if (!notes.length) {
    return (
      <p className="meta pad">
        No bookmarks or highlights yet. Tap the bookmark at the top to mark a page{canHighlight ? ', or select text to highlight it' : ''}.
      </p>
    );
  }
  return (
    <>
      <ul className="notes">
        {notes.map((n) => (
          <li key={n.id}>
            <button type="button" className="go" onClick={() => go(n)}>
              {n.kind === 'bookmark' ? (
                <span className="nk">
                  <BookmarkIcon filled /> {n.label || 'Bookmark'}
                </span>
              ) : (
                <>
                  <span className="nk">{n.label}</span>
                  <q style={{ '--hl': NOTE_COLORS[n.color ?? 'yellow'] } as React.CSSProperties}>{n.quote}</q>
                </>
              )}
              {n.note && <span className="nn">{n.note}</span>}
            </button>
            <span className="na">
              {n.kind === 'highlight' && (
                <button type="button" className="link" onClick={() => onEdit(n)}>
                  {n.note ? 'Edit note' : 'Add note'}
                </button>
              )}
              <button type="button" className="icon sm" aria-label="Delete" onClick={() => onDelete(n)}>
                <TrashIcon />
              </button>
            </span>
          </li>
        ))}
      </ul>
      <div className="acts">
        <a className="btn line" href={notesExportUrl('md', bookId)} download>
          Export as Markdown
        </a>
        <a className="btn line" href={notesExportUrl('json', bookId)} download>
          JSON
        </a>
      </div>
    </>
  );
}

export interface SearchHit {
  key: string;
  label: string;
  pre: string;
  match: string;
  post: string;
  target: string | number;
}

/** Search inside the book. `run` streams hits and progress; typing again cancels the last search. */
export function SearchPanel({
  run,
  go,
  onClear,
}: {
  run: (q: string, onHit: (h: SearchHit[]) => void, onProgress: (f: number) => void, signal: AbortSignal) => Promise<void>;
  go: (h: SearchHit) => void;
  onClear?: () => void;
}) {
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [progress, setProgress] = useState<number | null>(null);
  const ctrl = useRef<AbortController | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.focus();
    return () => ctrl.current?.abort();
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    ctrl.current?.abort();
    setHits([]);
    onClear?.();
    if (q.trim().length < 2) return;
    const c = new AbortController();
    ctrl.current = c;
    setProgress(0);
    await run(q.trim(), (h) => !c.signal.aborted && setHits((x) => [...x, ...h].slice(0, 500)), (f) => !c.signal.aborted && setProgress(f), c.signal).catch(() => {});
    if (!c.signal.aborted) setProgress(null);
  }

  return (
    <div className="search-panel">
      <form onSubmit={submit} role="search">
        <label className="sr" htmlFor="insearch">
          Search in this book
        </label>
        <input id="insearch" ref={input} className="input" type="search" placeholder="Search in this book" value={q} onChange={(e) => setQ(e.target.value)} />
      </form>
      {progress !== null && (
        <div className="pbar" role="progressbar" aria-label="Searching" aria-valuenow={Math.round(progress * 100)}>
          <i style={{ width: `${Math.max(3, progress * 100)}%` }} />
        </div>
      )}
      <ul className="hits" aria-live="polite">
        {hits.map((h) => (
          <li key={h.key}>
            <button type="button" onClick={() => go(h)}>
              <span className="nk">{h.label}</span>
              <span>
                …{h.pre.replace(/^…/, '')}
                <mark>{h.match}</mark>
                {h.post.replace(/…$/, '')}…
              </span>
            </button>
          </li>
        ))}
      </ul>
      {progress === null && q.trim().length >= 2 && hits.length === 0 && ctrl.current && <p className="meta pad">No matches.</p>}
      {hits.length >= 500 && <p className="meta pad">Showing the first 500 matches.</p>}
    </div>
  );
}

/** A small dialog to write or edit the note on a highlight. */
export function NoteEditor({ note, onSave, onClose }: { note: Pick<Note, 'quote' | 'note'> & { club?: boolean }; onSave: (text: string) => void; onClose: () => void }) {
  const [text, setText] = useState(note.note);
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    ref.current?.focus();
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    addEventListener('keydown', esc);
    return () => removeEventListener('keydown', esc);
  }, [onClose]);
  return (
    <div className="dialog" role="presentation" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <form
        className="panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ne-h"
        onSubmit={(e) => {
          e.preventDefault();
          onSave(text.trim());
        }}
      >
        <h2 id="ne-h">{note.club ? 'Share with the club' : 'Note'}</h2>
        {note.quote && <blockquote className="quote">{note.quote}</blockquote>}
        <div className="field">
          <label htmlFor="ne-t" className="sr">
            Your note
          </label>
          <textarea id="ne-t" ref={ref} className="input" rows={5} maxLength={note.club ? 1000 : 4000} placeholder={note.club ? 'Say something about it, or just share it' : undefined} value={text} onChange={(e) => setText(e.target.value)} />
        </div>
        <div className="book-actions">
          <button className="btn pri" type="submit">
            {note.club ? 'Share' : 'Save note'}
          </button>
          <button className="btn line" type="button" onClick={onClose}>
            Cancel
          </button>
        </div>
      </form>
    </div>
  );
}

/** Colour dots for a highlight. */
export function ColorDots({ value, onPick }: { value?: NoteColor | null; onPick: (c: NoteColor) => void }) {
  return (
    <>
      {(Object.keys(NOTE_COLORS) as NoteColor[]).map((c) => (
        <button key={c} type="button" className="hdot" aria-label={`Highlight ${c}`} aria-pressed={value === c} style={{ '--c': NOTE_COLORS[c] } as React.CSSProperties} onClick={() => onPick(c)} />
      ))}
    </>
  );
}
