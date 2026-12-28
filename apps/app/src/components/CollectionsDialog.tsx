import { ApiError } from '@digibook/ui';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { TrashIcon } from '../icons';
import { createCollection, deleteCollection, renameCollection, type Collection } from '../lib/library';

/** Create, rename and delete collections. Deleting a collection never deletes its books. */
export function CollectionsDialog({ collections, onChange, onClose }: { collections: Collection[]; onChange: (c: Collection[]) => void; onClose: () => void }) {
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => {
    first.current?.focus();
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    addEventListener('keydown', esc);
    return () => removeEventListener('keydown', esc);
  }, [onClose]);
  const oops = (err: unknown) => setError(err instanceof ApiError ? err.message : 'Not saved. Try again.');

  async function add(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    try {
      const c = await createCollection(name.trim());
      onChange([...collections, c].sort((a, b) => a.name.localeCompare(b.name)));
      setName('');
      setError(null);
    } catch (err) {
      oops(err);
    }
  }

  async function rename(c: Collection, next: string) {
    if (!next.trim() || next.trim() === c.name) return;
    try {
      await renameCollection(c.id, next.trim());
      onChange(collections.map((x) => (x.id === c.id ? { ...x, name: next.trim() } : x)));
      setError(null);
    } catch (err) {
      oops(err);
    }
  }

  async function remove(c: Collection) {
    try {
      await deleteCollection(c.id);
      onChange(collections.filter((x) => x.id !== c.id));
    } catch (err) {
      oops(err);
    }
  }

  return (
    <div className="dialog" role="presentation" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="panel" role="dialog" aria-modal="true" aria-labelledby="cd-h">
        <h2 id="cd-h">Collections</h2>
        <p className="meta">Group books into shelves. A book can be in several. Add books from each book's details.</p>
        <form className="newcol" onSubmit={add}>
          <label className="sr" htmlFor="cd-new">
            New collection
          </label>
          <input id="cd-new" ref={first} className="input" placeholder="New collection" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
          <button className="btn pri" type="submit" disabled={!name.trim()}>
            Create
          </button>
        </form>
        <ul className="colist">
          {collections.map((c) => (
            <li key={c.id}>
              <label className="sr" htmlFor={`cd-${c.id}`}>
                Name
              </label>
              <input id={`cd-${c.id}`} className="input" defaultValue={c.name} maxLength={80} onBlur={(e) => void rename(c, e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
              <span className="meta">{c.bookIds.length}</span>
              <button type="button" className="icon sm" aria-label={`Delete ${c.name}`} onClick={() => void remove(c)}>
                <TrashIcon />
              </button>
            </li>
          ))}
        </ul>
        {error && <p className="error">{error}</p>}
        <div className="book-actions">
          <button className="btn line" type="button" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
