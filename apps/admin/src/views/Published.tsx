import { formatBytes, formatDateTime } from '@digibook/ui';
import { useCallback, useEffect, useState } from 'react';
import { adminApi } from '../admin-api';

interface Row {
  id: string;
  title: string;
  authors: string;
  by: string | null;
  format: string;
  sizeBytes: number;
  open: boolean;
  takenDownAt: string | null;
  createdAt: string;
  readers: number;
}

/** Books authors put up for their readers. Staff can take one down, for example after a rights complaint. */
export function Published() {
  const [list, setList] = useState<Row[] | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [taking, setTaking] = useState<Row | null>(null);
  const [reason, setReason] = useState('');
  const load = useCallback(() => adminApi<{ books: Row[] }>('/published').then((r) => setList(r.books), (e: Error) => setMsg(e.message)), []);
  useEffect(() => void load(), [load]);
  async function takeDown(b: Row) {
    try {
      await adminApi(`/published/${b.id}/take-down`, { method: 'POST', body: { reason: reason.trim() } });
      setMsg(`${b.title} was taken down.`);
      setTaking(null);
      setReason('');
      await load();
    } catch (e) {
      setMsg((e as Error).message);
    }
  }
  return (
    <section aria-labelledby="h-pu">
      <div className="head">
        <div>
          <h1 id="h-pu">Published books</h1>
          <p className="sub">Books authors give to their readers. Approve an author under Users.</p>
        </div>
      </div>
      {msg && (
        <p className="meta" role="status" style={{ marginBottom: 12 }}>
          {msg}
        </p>
      )}
      <div className="panel">
        <div className="tw">
          <table className="stack">
            <thead>
              <tr>
                <th>Book</th>
                <th>Published by</th>
                <th>File</th>
                <th>Readers</th>
                <th>Added</th>
                <th>Links</th>
                <th>
                  <span className="sr">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {list?.map((b) => (
                <tr key={b.id}>
                  <td className="first" style={{ overflowWrap: 'anywhere', maxWidth: 320 }}>
                    {b.title}
                    {b.authors && <small>{b.authors}</small>}
                  </td>
                  <td data-l="Published by">{b.by ?? 'Deleted account'}</td>
                  <td data-l="File">
                    {b.format.toUpperCase()}, {formatBytes(b.sizeBytes)}
                  </td>
                  <td data-l="Readers">{b.readers.toLocaleString()}</td>
                  <td data-l="Added">{formatDateTime(b.createdAt)}</td>
                  <td data-l="Links">
                    <span className={`badge ${b.takenDownAt ? 'bad' : b.open ? 'ok' : 'warn'}`}>{b.takenDownAt ? 'Taken down' : b.open ? 'Open' : 'Stopped'}</span>
                  </td>
                  <td>
                    {!b.takenDownAt && (
                      <div className="rowact">
                        <button className="btn danger" type="button" onClick={() => setTaking(b)}>
                          Take down
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
              {list?.length === 0 && (
                <tr>
                  <td colSpan={7} className="first" style={{ color: 'var(--mute)' }}>
                    No author has published a book yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
      {taking && (
        <div className="scrim" role="presentation">
          <form
            className="modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="td-t"
            onSubmit={(e) => {
              e.preventDefault();
              void takeDown(taking);
            }}
          >
            <h3 id="td-t">Take down {taking.title}?</h3>
            <p>The file is deleted and its links stop working. Readers who have it can't open it any more, but keep their highlights. This can't be undone.</p>
            <div className="field" style={{ padding: 0 }}>
              <label htmlFor="td-r">Reason, saved in the audit log</label>
              <input id="td-r" className="input" autoFocus minLength={3} maxLength={300} required value={reason} onChange={(e) => setReason(e.target.value)} />
            </div>
            <div className="acts">
              <button className="btn" type="button" onClick={() => setTaking(null)}>
                Cancel
              </button>
              <button className="btn pri" type="submit" disabled={reason.trim().length < 3}>
                Take down
              </button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
}
