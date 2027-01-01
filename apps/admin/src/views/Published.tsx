import { formatBytes } from '@digibook/ui';
import { useCallback, useEffect, useState } from 'react';
import { adminApi } from '../admin-api';
import { Ago, Dialog, Head, ReasonForm, useToast } from '../parts';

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
  const { toast, say, fail } = useToast();
  const [taking, setTaking] = useState<Row | null>(null);
  const load = useCallback(() => adminApi<{ books: Row[] }>('/published').then((r) => setList(r.books), fail), [fail]);
  useEffect(() => void load(), [load]);
  async function takeDown(b: Row, reason: string) {
    await adminApi(`/published/${b.id}/take-down`, { method: 'POST', body: { reason } });
    say(`${b.title} was taken down.`);
    setTaking(null);
    await load();
  }
  return (
    <section aria-labelledby="h-pu">
      <Head id="h-pu" title="Published books" sub="Books authors give to their readers. Approve an author under Users." />
      <div className="panel">
        <table>
          <thead>
            <tr>
              <th>Book</th>
              <th>Published by</th>
              <th>Readers</th>
              <th>File</th>
              <th className="wide">Added</th>
              <th>Links</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {list?.map((b) => (
              <tr key={b.id}>
                <td className="first">
                  <b>{b.title}</b>
                  {b.authors && <small>{b.authors}</small>}
                </td>
                <td className="desk">{b.by ?? 'Deleted account'}</td>
                <td className="m num">
                  {b.readers.toLocaleString()}
                  <span className="phone"> {b.readers === 1 ? 'reader' : 'readers'}</span>
                </td>
                <td className="m num">
                  {b.format.toUpperCase()}, {formatBytes(b.sizeBytes)}
                </td>
                <td className="wide">
                  <Ago at={b.createdAt} />
                </td>
                <td className="m">
                  <span className={`st ${b.takenDownAt ? 'bad' : b.open ? 'ok' : 'warn'}`}>{b.takenDownAt ? 'Taken down' : b.open ? 'Open' : 'Stopped'}</span>
                </td>
                <td className="act">
                  {!b.takenDownAt && (
                    <button className="btn quiet danger" type="button" onClick={() => setTaking(b)}>
                      Take down<span className="sr"> {b.title}</span>
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {list?.length === 0 && (
              <tr>
                <td colSpan={7} className="first none">
                  No author has published a book yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {taking && (
        <Dialog label={`Take down ${taking.title}`} onClose={() => setTaking(null)}>
          <h3>Take down {taking.title}?</h3>
          <p>The file is deleted and its links stop working. Readers who have it can't open it any more, but keep their highlights. This can't be undone.</p>
          <ReasonForm action="Take down" onCancel={() => setTaking(null)} onConfirm={(reason) => takeDown(taking, reason)} />
        </Dialog>
      )}
      {toast}
    </section>
  );
}
