import { Hono } from 'hono';
import { z } from 'zod';
import { fail, type AppEnv } from '../http';
import { limit } from '../limit';

/**
 * Looks up a word in Wiktionary or a phrase in Wikipedia. It goes through here so Wikimedia sees digibook, not the
 * reader: only the words themselves are sent, and nothing is stored or logged. Answers are plain text.
 */
export const lookupRoutes = new Hono<AppEnv>();

const query = z.object({
  kind: z.enum(['word', 'wiki']),
  q: z.string().trim().min(1).max(120),
  lang: z.string().toLowerCase().regex(/^[a-z]{2,3}(-|$)/).transform((l) => l.split('-')[0]!).catch('en'),
});

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…' };
export function plain(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<[^>]*>/g, '')
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (all, e: string) => {
      if (e[0] !== '#') return ENTITIES[e.toLowerCase()] ?? all;
      const n = e[1]?.toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
    })
    .replace(/\s+/g, ' ')
    .trim();
}

interface Usage {
  partOfSpeech?: string;
  language?: string;
  definitions?: { definition?: string }[];
}
/** The book's language first, then English, then whatever there is. At most three kinds of word, four meanings each. */
export function entriesOf(body: Record<string, Usage[]>, lang: string) {
  const usages = body[lang] ?? body.en ?? Object.values(body)[0] ?? [];
  return usages
    .map((u) => ({ part: plain(u.partOfSpeech ?? ''), language: plain(u.language ?? ''), meanings: (u.definitions ?? []).map((d) => plain(d.definition ?? '').slice(0, 500)).filter(Boolean).slice(0, 4) }))
    .filter((u) => u.meanings.length)
    .slice(0, 3);
}

lookupRoutes.get('/', async (c) => {
  if (c.get('surface') !== 'app') fail(404, 'not_found', 'Not found.');
  const parsed = query.safeParse(c.req.query());
  if (!parsed.success) fail(400, 'invalid', 'Pick a shorter piece of text to look up.');
  const { kind, lang } = parsed.data;
  // Quotes and full stops at the edges come along with a selection.
  const q = parsed.data.q.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '').replace(/\s+/g, ' ');
  if (!q) fail(400, 'invalid', 'Pick a word to look up.');
  await limit(c.get('db'), `lookup:${c.get('me')!.user.id}`, 120, 3600_000);

  const agent = `digibook${c.env.LOOKUP_CONTACT ? ` (${c.env.LOOKUP_CONTACT})` : ''}`;
  const ask = async (url: string) => {
    const res = await fetch(url, { headers: { Accept: 'application/json', 'User-Agent': agent }, signal: AbortSignal.timeout(8000), cf: { cacheTtlByStatus: { '200-299': 86400, '404': 3600 }, cacheEverything: true } }).catch(() => null);
    if (res?.status === 404) return null;
    if (!res?.ok) fail(503, 'lookup_unavailable', "The dictionary didn't answer. Try again in a moment.");
    return (await res.json().catch(() => null)) as unknown;
  };
  const path = (s: string) => encodeURIComponent(s.replaceAll(' ', '_'));
  c.header('Cache-Control', 'private, max-age=86400');

  if (kind === 'word') {
    const lower = q.toLowerCase();
    for (const term of q === lower ? [q] : [lower, q]) {
      const body = (await ask(`https://en.wiktionary.org/api/rest_v1/page/definition/${path(term)}`)) as Record<string, Usage[]> | null;
      const entries = body ? entriesOf(body, lang) : [];
      if (entries.length) return c.json({ title: term, entries, url: `https://en.wiktionary.org/wiki/${path(term)}` });
    }
    return c.json({ title: q, entries: [], url: null });
  }
  for (const l of new Set([lang, 'en'])) {
    const body = (await ask(`https://${l}.wikipedia.org/api/rest_v1/page/summary/${path(q)}`)) as { title?: string; description?: string; extract?: string; type?: string } | null;
    if (body?.extract && body.title) return c.json({ title: body.title, about: body.description ?? '', text: body.extract.slice(0, 1500), url: `https://${l}.wikipedia.org/wiki/${path(body.title)}` });
  }
  return c.json({ title: q, about: '', text: '', url: null });
});
