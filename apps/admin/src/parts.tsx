import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { CloseIcon, SearchIcon } from './icons';

// Pieces every admin page shares, so each page looks and behaves the same.

export function Head({ id, title, sub, children }: { id: string; title: string; sub?: ReactNode; children?: ReactNode }) {
  return (
    <div className="head">
      <div>
        <h1 id={id}>{title}</h1>
        {sub && <p className="sub">{sub}</p>}
      </div>
      {children}
    </div>
  );
}

/** One choice out of a few. */
export function Seg<K extends string>({ label, options, value, onChange }: { label: string; options: readonly (readonly [K, string])[]; value: K | undefined; onChange: (k: K) => void }) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map(([k, text]) => (
        <button key={k} type="button" aria-pressed={value === k} onClick={() => onChange(k)}>
          {text}
        </button>
      ))}
    </div>
  );
}

export type Access = 'off' | 'staff' | 'plus' | 'everyone';
const ACCESS = [
  ['off', 'Off'],
  ['staff', 'Staff'],
  ['plus', 'Plus'],
  ['everyone', 'Everyone'],
] as const;
/** Who can use something. Plus and Everyone always include staff. */
export const AccessPicker = (p: { label: string; value: Access | undefined; onChange: (a: Access) => void }) => <Seg options={ACCESS} {...p} />;

/** A part of the Settings page: title and one line on top, one card of rows below. */
export function Section({ id, title, text, children }: { id: string; title: string; text: ReactNode; children: ReactNode }) {
  return (
    <section className="sec" id={id} aria-labelledby={`${id}-t`}>
      <h2 id={`${id}-t`}>{title}</h2>
      <p className="meta">{text}</p>
      <div className="panel">{children}</div>
    </section>
  );
}

/** A row of a Section: what it is on the left, its control on the right. */
export function Row({ title, text, htmlFor, children }: { title: ReactNode; text?: ReactNode; htmlFor?: string; children?: ReactNode }) {
  return (
    <div className="line">
      <div>
        {htmlFor ? <label htmlFor={htmlFor}>{title}</label> : <b>{title}</b>}
        {text && <p className="meta">{text}</p>}
      </div>
      {children}
    </div>
  );
}

export function Search({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="search">
      <SearchIcon />
      <input type="search" aria-label={label} placeholder={label} value={value} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

export function Pager({ page, size, total, onPage }: { page: number; size: number; total: number; onPage: (p: number) => void }) {
  if (!total) return null;
  const last = (page + 1) * size >= total;
  return (
    <div className="foot">
      <span>
        {(page * size + 1).toLocaleString()} to {Math.min(total, (page + 1) * size).toLocaleString()} of {total.toLocaleString()}
      </span>
      {total > size && (
        <span>
          <button className="btn quiet" type="button" disabled={page === 0} onClick={() => onPage(page - 1)}>
            Previous
          </button>
          <button className="btn quiet" type="button" disabled={last} onClick={() => onPage(page + 1)}>
            Next
          </button>
        </span>
      )}
    </div>
  );
}

/**
 * A native modal dialog, so focus, Escape and the page behind are handled by the browser.
 * "sheet" is the details panel: on the right on a computer, from the bottom on a phone.
 */
export function Dialog({ kind = 'modal', label, onClose, children }: { kind?: 'modal' | 'sheet' | 'modal wide'; label: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    d.showModal();
    // The browser focuses the first control; a dialog can name a better one.
    d.querySelector<HTMLElement>('[data-focus]')?.focus();
    return () => d.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={kind}
      aria-label={label}
      onCancel={(e) => {
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        onClose();
      }}
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="in">
        {kind === 'sheet' && (
          <button className="icon x" type="button" aria-label="Close" onClick={onClose}>
            <CloseIcon />
          </button>
        )}
        {children}
      </div>
    </dialog>
  );
}

/** Asks for the reason the audit log keeps, before something that can't be taken back. */
export function ReasonForm({ action, onCancel, onConfirm }: { action: string; onCancel: () => void; onConfirm: (reason: string) => Promise<unknown> }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await onConfirm(reason.trim());
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit}>
      <div className="field">
        <label htmlFor="reason">Reason, saved in the audit log</label>
        <input id="reason" className="input" autoFocus minLength={3} maxLength={300} required value={reason} onChange={(e) => setReason(e.target.value)} />
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="acts">
        <button className="btn" type="button" onClick={onCancel}>
          Cancel
        </button>
        <button className="btn danger" type="submit" disabled={busy || reason.trim().length < 3}>
          {action}
        </button>
      </div>
    </form>
  );
}

/** Word of what just happened, over the page. Good news leaves by itself, a problem stays until it is closed. */
export function useToast() {
  const [msg, setMsg] = useState<{ text: string; bad: boolean } | null>(null);
  useEffect(() => {
    if (!msg || msg.bad) return;
    const t = setTimeout(() => setMsg(null), 6000);
    return () => clearTimeout(t);
  }, [msg]);
  const say = useCallback((text: string) => setMsg({ text, bad: false }), []);
  const fail = useCallback((e: unknown) => setMsg({ text: (e as Error).message, bad: true }), []);
  const toast = (
    <div className="toasts" role="status">
      {msg && (
        <div className={`toast${msg.bad ? ' bad' : ''}`}>
          <span>{msg.text}</span>
          <button className="icon" type="button" aria-label="Dismiss" onClick={() => setMsg(null)}>
            <CloseIcon />
          </button>
        </div>
      )}
    </div>
  );
  return { toast, say, fail };
}

/** "5 h ago", "Yesterday", then the date. The full time shows on hover. */
export function Ago({ at, none = 'Never' }: { at: string | null; none?: string }) {
  if (!at) return <>{none}</>;
  const d = new Date(at);
  const min = Math.floor((Date.now() - d.getTime()) / 60_000);
  const midnight = new Date();
  midnight.setHours(0, 0, 0, 0);
  const days = Math.ceil((midnight.getTime() - d.getTime()) / 86400_000);
  const text =
    min < 1 ? 'Just now' : min < 60 ? `${min} min ago` : days <= 0 ? `${Math.floor(min / 60)} h ago` : days === 1 ? 'Yesterday' : days < 7 ? `${days} days ago` : d.toLocaleDateString('en-SG', { day: 'numeric', month: 'short', year: 'numeric' });
  return (
    <time dateTime={at} title={d.toLocaleString('en-SG', { dateStyle: 'medium', timeStyle: 'short' })}>
      {text}
    </time>
  );
}
