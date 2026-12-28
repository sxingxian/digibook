import { useEffect, useState } from 'react';
import { noteCover } from './lib/wait';

/** Minimal client-side routing: the path is the state. Links call go() so the page never reloads. */
export function usePath(): string {
  const [path, setPath] = useState(location.pathname);
  useEffect(() => {
    const on = () => setPath(location.pathname);
    addEventListener('popstate', on);
    return () => removeEventListener('popstate', on);
  }, []);
  return path;
}

export function go(path: string, replace = false) {
  if (replace) history.replaceState(null, '', path);
  else history.pushState(null, '', path);
  dispatchEvent(new PopStateEvent('popstate'));
}

/** The part after #, for pages with sections. */
export function useHash(): string {
  const [hash, setHash] = useState(location.hash.slice(1));
  useEffect(() => {
    const on = () => setHash(location.hash.slice(1));
    addEventListener('popstate', on);
    addEventListener('hashchange', on);
    return () => {
      removeEventListener('popstate', on);
      removeEventListener('hashchange', on);
    };
  }, []);
  return hash;
}

/** onClick for <a href>: same-tab navigation without a reload, but keeps cmd/ctrl-click working. */
export function link(e: React.MouseEvent<HTMLAnchorElement>) {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
  e.preventDefault();
  const href = e.currentTarget.getAttribute('href')!;
  const book = /^\/read\/([0-9a-f-]{36})/.exec(href)?.[1];
  if (book) noteCover(book);
  go(href);
}
