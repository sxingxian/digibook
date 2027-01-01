/**
 * Requests to addresses a reader typed or a catalogue gave: public https hosts only, every redirect checked again, and
 * never more than `max` bytes read. Workers can't reach private networks; this also keeps digibook's own hosts out.
 */
export function publicHost(raw: string): boolean {
  const host = raw.toLowerCase().replace(/\.$/, '');
  return internetHost(host) && host !== 'midnightpoetry.studio' && !host.endsWith('.midnightpoetry.studio');
}

/** A name on the internet: no IP addresses and no names that only work on a local network. */
export function internetHost(host: string): boolean {
  return host.includes('.') && !/^[\d.]+$/.test(host) && !host.startsWith('[') && !/\.(local|internal|localhost)$/.test(host);
}

export function publicUrl(raw: string, base?: string): URL | null {
  if (raw.length > 2000) return null;
  let u: URL;
  try {
    u = new URL(raw.trim(), base);
  } catch {
    return null;
  }
  if (u.protocol === 'http:' && base) u.protocol = 'https:'; // Old catalogues still write http links.
  if (u.protocol !== 'https:' || u.username || u.password || !publicHost(u.hostname)) return null;
  u.hash = '';
  return u;
}

export class OutboundError extends Error {}

/** Follows at most five redirects. `auth` goes to its own origin only, never along to another. */
export async function getPublic(url: URL, opts: { accept: string; auth?: { origin: string; header: string } | null; timeout?: number }): Promise<{ res: Response; url: URL }> {
  let at = url;
  // The wait is for an answer, not for a long download that follows it.
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), opts.timeout ?? 15_000);
  try {
    for (let hop = 0; hop < 6; hop++) {
      const headers: Record<string, string> = { Accept: opts.accept, 'User-Agent': 'Mozilla/5.0 (compatible; OPDS reader)' };
      if (opts.auth && at.origin === opts.auth.origin) headers.Authorization = opts.auth.header;
      const res = await fetch(at.href, { headers, redirect: 'manual', signal: stop.signal }).catch(() => null);
      if (!res) throw new OutboundError("The catalogue didn't answer. Check its address, and that it can be reached from the internet.");
      const to = res.status >= 300 && res.status < 400 ? res.headers.get('Location') : null;
      if (!to) return { res, url: at };
      void res.body?.cancel();
      const next = publicUrl(to, at.href);
      if (!next) throw new OutboundError('The catalogue sent us to an address we can’t use.');
      at = next;
    }
    throw new OutboundError('The catalogue keeps redirecting.');
  } finally {
    clearTimeout(timer);
  }
}

/** The body, or null when it is larger than `max`. */
export async function readUpTo(res: Response, max: number): Promise<Uint8Array | null> {
  if (Number(res.headers.get('Content-Length')) > max) return void res.body?.cancel(), null;
  const parts: Uint8Array[] = [];
  let size = 0;
  const reader = res.body?.getReader();
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) return void reader.cancel(), null;
    parts.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) out.set(p, at), (at += p.length);
  return out;
}
