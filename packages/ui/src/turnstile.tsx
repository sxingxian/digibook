import { useEffect, useRef } from 'react';

declare global {
  interface Window {
    turnstile?: {
      render: (el: HTMLElement, opts: { sitekey: string; action?: string; callback: (t: string) => void; 'expired-callback': () => void; theme?: string }) => string;
      reset: (id: string) => void;
      remove: (id: string) => void;
    };
  }
}

let loading: Promise<void> | null = null;
function load(): Promise<void> {
  loading ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('turnstile'));
    document.head.append(s);
  });
  return loading;
}

/** Cloudflare Turnstile bot check. Calls onToken with a fresh token, or null when it expires. */
export function Turnstile({ siteKey, onToken, resetKey }: { siteKey: string; onToken: (t: string | null) => void; resetKey: number }) {
  const el = useRef<HTMLDivElement>(null);
  const id = useRef<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    load()
      .then(() => {
        if (cancelled || !el.current || !window.turnstile) return;
        id.current = window.turnstile.render(el.current, { sitekey: siteKey, callback: onToken, 'expired-callback': () => onToken(null), theme: 'auto' });
      })
      .catch(() => onToken(null));
    return () => {
      cancelled = true;
      if (id.current) window.turnstile?.remove(id.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [siteKey]);
  useEffect(() => {
    if (resetKey && id.current) window.turnstile?.reset(id.current);
  }, [resetKey]);
  return <div ref={el} style={{ minHeight: 65, marginBottom: 12 }} />;
}
