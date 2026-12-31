import { ApiError, formatBytes, Spin } from '@digibook/ui';
import { useEffect, useRef, useState, type DragEvent } from 'react';
import type { Me } from '../App';
import { Progress, Ribbon } from '../components/Bits';
import { Cover } from '../components/Cover';
import { Lines } from '../components/Waiting';
import { LockIcon } from '../icons';
import { listSources, uploadBook, type Source } from '../lib/books';
import { listCatalogues, type Catalogue } from '../lib/connections';
import { ACCEPT, type Format } from '../lib/formats';
import { inspectBook, MAX_BOOK_BYTES } from '../lib/inspect';
import { ofBytes } from '../lib/wait';
import { link } from '../router';

type State = 'waiting' | 'checking' | 'uploading' | 'saving' | 'added' | 'refused';
export interface Item {
  key: string;
  file: File;
  state: State;
  progress: number;
  message?: string;
  title?: string;
  bookId?: string;
  format?: Format;
}

let seq = 0;

/** Where books go, and the ones being added right now, one after another. */
export function useUploads() {
  const [sources, setSources] = useState<Source[] | null>(null);
  const [sourceId, setSourceId] = useState('');
  const [items, setItems] = useState<Item[]>([]);
  const busy = useRef(false);
  const queue = useRef<Item[]>([]);

  const [unread, setUnread] = useState<string | null>(null);
  const load = () => {
    setUnread(null);
    void listSources().then(
      ({ sources }) => {
        setSources(sources);
        const usable = sources.filter((s) => s.usable);
        setSourceId(localStorage.getItem('db-source') && usable.some((s) => s.id === localStorage.getItem('db-source')) ? localStorage.getItem('db-source')! : (usable[0]?.id ?? ''));
      },
      (e: Error) => setUnread(e.message),
    );
  };
  useEffect(load, []);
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
        const id = await uploadBook(result.file ?? item.file, result, target, (f) => patch(item.key, f < 1 ? { progress: f } : { progress: 1, state: 'saving' }));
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
  return { sources, sourceId, setSourceId, items, unread, load, add };
}

export function Upload({ me }: { me: Me }) {
  const { sources, sourceId, setSourceId, items, unread, load, add } = useUploads();
  const [over, setOver] = useState(false);
  const [cats, setCats] = useState<Catalogue[]>([]);
  useEffect(() => void listCatalogues().then(setCats, () => {}), []);
  const kindle = me.features?.includes('kindle');

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    if (e.dataTransfer.files.length) add(e.dataTransfer.files);
  };

  const usable = sources?.filter((s) => s.usable) ?? [];
  const target = sources?.find((s) => s.id === sourceId);

  return (
    <main className="scroll add">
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
        <h1>
          <span className="mouse">
            Drop books here <Ribbon /> or choose them from this device.
          </span>
          <span className="touch">
            Choose books <Ribbon /> from this device.
          </span>
        </h1>
        <span className="do">
          <span className="btn pri big">Choose files</span>
          <span className="sub">EPUB, PDF, CBZ, MOBI, AZW3 and FB2 without DRM, up to {formatBytes(MAX_BOOK_BYTES)} each</span>
        </span>
        <input
          className="sr"
          type="file"
          multiple
          aria-label="Choose book files"
          accept={ACCEPT}
          disabled={!sourceId}
          onChange={(e) => {
            if (e.target.files?.length) add(e.target.files);
            e.target.value = '';
          }}
        />
      </label>
      <section>
        {unread ? (
          <div className="again">
            <p className="error">{unread}</p>
            <button className="btn line" type="button" onClick={load}>
              Try again
            </button>
          </div>
        ) : sources === null ? (
          <Lines n={2} label="Loading your storage" />
        ) : usable.length === 0 ? (
          <div className="nostore">
            <h2>Connect storage first</h2>
            <p className="meta">
              Hosted storage is not available on your account yet. Connect your own S3-compatible storage, such as a NAS through Cloudflare Tunnel or a Backblaze B2 bucket, and your books go there.
            </p>
            <a className="btn pri" href="/settings#storage" onClick={link}>
              Connect storage
            </a>
          </div>
        ) : (
          <div className="dest">
            <label htmlFor="dest">Keep these books in</label>
            <select id="dest" value={sourceId} onChange={(e) => setSourceId(e.target.value)}>
              {usable.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                  {s.kind === 'r2' ? '' : s.status === 'ok' ? ', healthy' : ', failing its check'}
                </option>
              ))}
            </select>
          </div>
        )}
        {(cats.length > 0 || kindle) && (
          <p className="from">
            Or from{' '}
            {kindle && (
              <a className="btn line" href="/upload/kindle" onClick={link}>
                Kindle
              </a>
            )}
            {cats.map((c) => (
              <a key={c.id} className="btn line" href={`/upload/from/${c.id}`} onClick={link}>
                {c.name}
              </a>
            ))}
          </p>
        )}
        {target?.status === 'failing' && <p className="error">This source failed its last check. Uploads may not work until it is fixed in Settings.</p>}
        {items.length > 0 && (
          <p className="tally" role="status">
            {items.filter((i) => i.state === 'added').length} of {items.length} added
          </p>
        )}
        <div className="queue">
          {items.map((it) => (
            <QueueItem key={it.key} item={it} />
          ))}
        </div>
        <div className="note">
          <LockIcon />
          <span>Each book is encrypted on this device with its own key before it is stored. Files that fail a check are never uploaded.</span>
        </div>
      </section>
    </main>
  );
}

export function QueueItem({ item }: { item: Item }) {
  const detail =
    item.state === 'refused'
      ? item.message
      : item.state === 'checking'
        ? 'Checking format and DRM'
        : item.state === 'uploading'
          ? `Uploading, ${ofBytes(item.progress, item.file.size)}`
          : item.state === 'saving'
            ? 'Saving to your library'
            : `${formatBytes(item.file.size)}, ${item.state === 'added' ? 'in your library' : 'in the queue'}`;
  const moving = item.state === 'checking' || item.state === 'saving';
  return (
    <div className="qi">
      <Cover book={{ id: item.key, title: item.title ?? item.file.name, authors: '', format: item.format ?? 'epub', hasCover: false, progress: null }} ribbon={false} />
      <div>
        <p>{item.title ?? item.file.name}</p>
        <span>{detail}</span>
        {(moving || item.state === 'uploading') && <Progress value={item.state === 'checking' ? null : item.progress} label={`Adding ${item.file.name}`} />}
      </div>
      {item.state === 'added' ? (
        <a className="btn pri" href={`/read/${item.bookId}`} onClick={link}>
          Read
        </a>
      ) : (
        <span className={`st${item.state === 'refused' ? ' bad' : ''}`}>
          {item.state === 'uploading' ? `${Math.floor(item.progress * 100)}%` : moving ? <Spin /> : item.state === 'refused' ? 'Not added' : 'Waiting'}
        </span>
      )}
    </div>
  );
}
