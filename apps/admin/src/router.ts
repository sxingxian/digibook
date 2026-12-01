import { BASE } from '@digibook/ui';
import { useEffect, useState } from 'react';

/** The portal lives under /admin. Views use paths without it ('/users'); links and the address bar carry it. */
export const to = (path: string) => `${BASE}${path === '/' ? '/' : path}`;
const strip = (pathname: string) => (pathname.startsWith(BASE) ? pathname.slice(BASE.length) : pathname) || '/';

/** Minimal client-side routing: the path is the state. Links call go() so the page never reloads. */
export function usePath(): string {
  const [path, setPath] = useState(strip(location.pathname));
  useEffect(() => {
    const on = () => setPath(strip(location.pathname));
    addEventListener('popstate', on);
    return () => removeEventListener('popstate', on);
  }, []);
  return path;
}

export function go(path: string, replace = false) {
  if (replace) history.replaceState(null, '', to(path));
  else history.pushState(null, '', to(path));
  dispatchEvent(new PopStateEvent('popstate'));
}

/** onClick for <a href={to(...)}>: same-tab navigation without a reload, but keeps cmd/ctrl-click working. */
export function link(e: React.MouseEvent<HTMLAnchorElement>) {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
  e.preventDefault();
  go(strip(e.currentTarget.getAttribute('href')!));
}
