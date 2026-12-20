import { ApiError, formatBytes } from '@digibook/ui';
import { useEffect, useRef, useState, type DragEvent } from 'react';
import { Cover } from '../components/Cover';
import { LockIcon, UploadIcon } from '../icons';
import { listSources, uploadBook, type Source } from '../lib/books';
import { inspectBook, MAX_BOOK_BYTES } from '../lib/inspect';
import { link } from '../router';

type State = 'waiting' | 'checking' | 'uploading' | 'added' | 'refused';
interface Item {
  key: string;
  file: File;
  state: State;
  progress: number;
  message?: string;
  title?: string;
  bookId?: string;
  format?: 'epub' | 'pdf';
}

let seq = 0;

export function Upload() {
  const [sources, setSources] = useState<Source[] | null>(null);
  const [sourceId, setSourceId] = useState('');
  const [items, setItems] = useState<Item[]>([]);
  const [over, setOver] = useState(false);
  const busy = useRef(false);
  const queue = useRef<Item[]>([]);

  useEffect(() => {
    void listSources().then(({ sources }) => {
      setSources(sources);
      const usable = sources.filter((s) => s.usable);
      setSourceId(localStorage.getItem('db-source') && usable.some((s) => s.id === localStorage.getItem('db-source')) ? localStorage.getItem('db-source')! : (usable[0]?.id ?? ''));
    });
  }, []);
  useEffect(() => {
    if (sourceId) localStorage.setItem('db-source', sourceId);
  }, [sourceId]);

  const patch = (key: string, p: Partial<Item>) => setItems((all) => all.map((it) => (it.key === key ? { ...it, ...p } : it)));

  async function run(target: string) {
    if (busy.current) return;
    busy.current = true;
    while (queue.current.length) {
      const item = queue.current.shift()!;
      patch(item.key, { state: 'checking' });
      const result = await inspectBook(item.file);
      if (!result.ok) {
        patch(item.key, { state: 'refused', message: result.reason });
        continue;
      }
      patch(item.key, { state: 'uploading', title: result.title, format: result.format });
      try {
        const id = await uploadBook(item.file, result, target, (f) => patch(item.key, { progress: f }));
        patch(item.key, { state: 'added', bookId: id, progress: 1 });
      } catch (err) {
        patch(item.key, { state: 'refused', message: err instanceof ApiError ? err.message : 'The upload failed. Check your connection and try again.' });
      }
    }
    busy.current = false;
  }

  function add(files: FileList | File[]) {
    if (!sourceId) return;
    const next = [...files].map((file) => ({ key: `f${++seq}`, file, state: 'waiting' as State, progress: 0 }));
    setItems((all) => [...next, ...all]);
    queue.current.push(...next);
    void run(sourceId);
  }

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    if (e.dataTransfer.files.length) add(e.dataTransfer.files);
  };

  const usable = sources?.filter((s) => s.usable) ?? [];
  const target = sources?.find((s) => s.id === sourceId);

  return (
    <>
      <div className="top page">
        <b style={{ fontWeight: 500 }}>Add books</b>
      </div>
      <div className="scroll">
        <h1>Add books</h1>
        <p className="sub">EPUB or PDF up to {formatBytes(MAX_BOOK_BYTES)} each, without DRM.</p>
        <div className="two">
          <div>
            <label
              className={`drop${over ? ' over' : ''}`}
              onDragOver={(e) => {
                e.preventDefault();
                setOver(true);
              }}
              onDragLeave={() => setOver(false)}
              onDrop={onDrop}
              aria-disabled={!sourceId}
            >
              <UploadIcon />
              <strong>Drop books here</strong>
              <span>or choose EPUB and PDF files from this device</span>
              <input
                className="sr"
                type="file"
                multiple
                accept=".epub,.pdf,application/epub+zip,application/pdf"
                disabled={!sourceId}
                onChange={(e) => {
                  if (e.target.files?.length) add(e.target.files);
                  e.target.value = '';
                }}
              />
            </label>
            {items.length > 0 && (
              <div className="queue" aria-live="polite">
                {items.map((it) => (
                  <QueueItem key={it.key} item={it} />
                ))}
              </div>
            )}
          </div>
          <div className="panel">
            <h2>Where should these go?</h2>
            {sources === null ? (
              <p className="meta">Loading your storage…</p>
            ) : usable.length === 0 ? (
              <>
                <p className="meta" style={{ marginTop: 0 }}>
                  Hosted storage is not available on your account yet. Connect your own S3-compatible storage, such as a NAS through Cloudflare Tunnel or a Backblaze B2 bucket, and your books go there.
                </p>
                <a className="btn pri" href="/settings#storage" onClick={link}>
                  Connect storage
                </a>
              </>
            ) : (
              <div className="field">
                <label htmlFor="dest">Storage</label>
                <select id="dest" value={sourceId} onChange={(e) => setSourceId(e.target.value)}>
                  {usable.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                      {s.kind === 'r2' ? '' : s.status === 'ok' ? ' · healthy' : ' · failing its check'}
                    </option>
                  ))}
                </select>
              </div>
            )}
            {target?.status === 'failing' && <p className="error">This source failed its last check. Uploads may not work until it is fixed in Settings.</p>}
            <div className="note">
              <LockIcon />
              <span>Each book is encrypted on this device with its own key before it is stored. Files that fail a check are never uploaded.</span>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

const LABEL: Record<State, string> = { waiting: 'Waiting', checking: 'Checking', uploading: 'Uploading', added: 'Added', refused: 'Not added' };

function QueueItem({ item }: { item: Item }) {
  const detail =
    item.state === 'refused'
      ? item.message
      : item.state === 'checking'
        ? 'checking format and DRM'
        : item.state === 'uploading'
          ? 'encrypting and uploading'
          : item.state === 'added'
            ? 'in your library'
            : 'in the queue';
  return (
    <div className="qi">
      <Cover book={{ id: item.key, title: item.title ?? item.file.name, authors: '', format: item.format ?? 'epub', hasCover: false, progress: null }} ribbon={false} />
      <div>
        <p>{item.title ?? item.file.name}</p>
        <span>
          {formatBytes(item.file.size)} · {detail}
        </span>
        {item.state === 'uploading' && (
          <div className="pbar" role="progressbar" aria-label={`Uploading ${item.file.name}`} aria-valuenow={Math.round(item.progress * 100)}>
            <i style={{ width: `${Math.max(3, item.progress * 100)}%` }} />
          </div>
        )}
      </div>
      {item.state === 'added' ? (
        <a className="st ok" href={`/read/${item.bookId}`} onClick={link}>
          Read
        </a>
      ) : (
        <span className={`st${item.state === 'refused' ? ' bad' : item.state === 'uploading' ? ' warn' : ''}`}>
          {item.state === 'uploading' ? `${Math.round(item.progress * 100)}%` : LABEL[item.state]}
        </span>
      )}
    </div>
  );
}
