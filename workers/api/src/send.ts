import { annotations, books, connectionItems, connections } from '@digibook/db';
import { and, asc, eq, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import type { Db } from '@digibook/db';
import { openSecret } from './crypto';
import { asReader, asUser } from './db';
import type { Env } from './env';

/** Sends highlights and notes to Readwise or Notion. New and changed ones only; what was deleted here stays there. */
export type Kind = 'readwise' | 'notion';
export const KINDS: Kind[] = ['readwise', 'notion'];
export const secretId = (userId: string, kind: Kind) => `connection:${userId}:${kind}`;

/** `refused`: the key no longer works, so the reader has to act. Otherwise it is worth trying again later. */
export class SendError extends Error {
  constructor(
    message: string,
    readonly refused = false,
    readonly status = 0,
  ) {
    super(message);
  }
}

interface Mark {
  id: string;
  bookId: string;
  title: string;
  authors: string;
  quote: string;
  note: string;
  label: string;
  color: string | null;
  locator: string;
  progress: number | null;
  createdAt: Date;
  /** When it last changed, exactly: a JavaScript date would lose the microseconds, and it would be sent for ever. */
  version: string;
  remoteId: string | null;
}
type Done = { id: string; version: string; remoteId?: string | null };
type Link = { userId: string; kind: Kind; secret: string; target: string | null };

const NAMES = { readwise: 'Readwise', notion: 'Notion' };
async function ask(kind: Kind, url: string, init: RequestInit): Promise<Response> {
  const res = await fetch(url, { ...init, redirect: 'manual', signal: AbortSignal.timeout(20_000) }).catch(() => null);
  if (!res) throw new SendError(`${NAMES[kind]} didn't answer. We'll try again later.`);
  if (res.ok) return res;
  void res.body?.cancel();
  if (res.status === 401) throw new SendError(`${NAMES[kind]} no longer accepts this key. Disconnect, then connect again.`, true, 401);
  if (res.status === 429) throw new SendError(`${NAMES[kind]} is busy. The rest goes later.`, false, 429);
  throw new SendError(`${NAMES[kind]} answered with an error (${res.status}). We'll try again later.`, false, res.status);
}

// ===== Readwise (readwise.io/api_deets) =====

const readwise = (secret: string, path: string, init: RequestInit = {}) => ask('readwise', `https://readwise.io/api/v2${path}`, { ...init, headers: { Authorization: `Token ${secret}`, 'Content-Type': 'application/json' } });
export const checkReadwise = (secret: string) => readwise(secret, '/auth/');

export const readwiseItem = (m: Mark, app: string) => ({
  text: m.quote.slice(0, 8191),
  title: m.title.slice(0, 511),
  author: m.authors.slice(0, 1024) || undefined,
  source_type: 'digibook',
  category: 'books',
  note: m.note.slice(0, 8191) || undefined,
  location: Math.round((m.progress ?? 0) * 100_000),
  location_type: 'order',
  highlighted_at: m.createdAt.toISOString(),
  // Its own address, so a changed one replaces the old one there.
  highlight_url: linkTo(m, app),
});
const linkTo = (m: Mark, app: string) => `${app}/read/${m.bookId}?h=${m.id}&at=${encodeURIComponent(m.locator)}`.slice(0, 2000);

async function toReadwise(link: Link, marks: Mark[], app: string): Promise<Done[]> {
  await readwise(link.secret, '/highlights/', { method: 'POST', body: JSON.stringify({ highlights: marks.map((m) => readwiseItem(m, app)) }) });
  return marks.map(({ id, version }) => ({ id, version }));
}

// ===== Notion (developers.notion.com) =====

const notion = (secret: string, method: string, path: string, body?: object) =>
  ask('notion', `https://api.notion.com/v1${path}`, { method, headers: { Authorization: `Bearer ${secret}`, 'Notion-Version': '2026-03-11', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then((r) => r.json() as Promise<Record<string, unknown>>);

/** The page's id, from its address or the id alone. */
export const notionPage = (s: string) => {
  const id = /([0-9a-f]{32})(?:[?#]|$)/i.exec(s.trim().replace(/-(?=[0-9a-f]{4}-|[0-9a-f]{12}(?:$|[?#]))/gi, ''))?.[1];
  return id?.toLowerCase() ?? null;
};
export async function checkNotion(secret: string, page: string): Promise<string> {
  const p = (await notion(secret, 'GET', `/pages/${page}`)) as { properties?: Record<string, { type?: string; title?: { plain_text?: string }[] }> };
  const title = Object.values(p.properties ?? {}).find((x) => x.type === 'title')?.title;
  return (title ?? []).map((t) => t.plain_text ?? '').join('').slice(0, 200) || 'Untitled page';
}

/** Notion takes at most 2,000 characters in one run of text. */
const runs = (text: string, extra: object = {}) => (text.match(/[\s\S]{1,1900}/g) ?? []).map((content) => ({ type: 'text', text: { content }, ...extra }));
export const notionBlock = (m: Mark, app: string) => {
  const where = m.label.slice(0, 300) || (m.progress !== null ? `${Math.round(m.progress * 100)}%` : 'Open in digibook');
  return {
    rich_text: [
      ...runs(m.quote),
      ...(m.note ? runs(`\n${m.note}`, { annotations: { bold: true } }) : []),
      { type: 'text', text: { content: `\n${where}`, link: { url: linkTo(m, app) } }, annotations: { color: 'gray' } },
    ],
    color: `${m.color ?? 'yellow'}_background`,
  };
};

/** Requests one call may make to Notion: Workers on the free plan allow 50, and the database needs a few. */
const NOTION_CALLS = 30;
/** `pages` has each book's page as far as known; new ones are added to it. A page deleted in Notion goes to `lost`. */
async function toNotion(link: Link, marks: Mark[], app: string, pages: Map<string, string>, lost: Set<string>, keep: (done: Done[]) => Promise<void>): Promise<number> {
  let left = NOTION_CALLS;
  let sent = 0;
  for (const bookId of new Set(marks.map((m) => m.bookId))) {
    const mine = marks.filter((m) => m.bookId === bookId);
    const fresh = mine.filter((m) => !m.remoteId);
    if (left < 2) break;
    try {
      if (fresh.length) {
        let page = pages.get(bookId);
        if (!page) {
          left--;
          const made = await notion(link.secret, 'POST', '/pages', {
            parent: { page_id: link.target },
            properties: { title: { title: runs(mine[0]!.title.slice(0, 500)) } },
            children: mine[0]!.authors ? [{ object: 'block', type: 'paragraph', paragraph: { rich_text: runs(mine[0]!.authors) } }] : [],
          });
          page = String(made.id);
          pages.set(bookId, page);
          await keep([{ id: bookId, version: new Date().toISOString(), remoteId: page }]);
        }
        left--;
        const added = (await notion(link.secret, 'PATCH', `/blocks/${page}/children`, { children: fresh.map((m) => ({ object: 'block', type: 'quote', quote: notionBlock(m, app) })) })) as { results?: { id: string }[] };
        await keep(fresh.map((m, i) => ({ id: m.id, version: m.version, remoteId: added.results?.[i]?.id ?? 'sent' })));
        sent += fresh.length;
      }
      for (const m of mine.filter((m) => m.remoteId)) {
        if (left-- < 1) return sent;
        // Taken out of Notion by hand: it stays out.
        await notion(link.secret, 'PATCH', `/blocks/${m.remoteId}`, { quote: notionBlock(m, app) }).catch((e) => {
          if (!(e instanceof SendError) || (e.status !== 404 && e.status !== 400)) throw e;
        });
        await keep([{ id: m.id, version: m.version, remoteId: m.remoteId }]);
        sent++;
      }
    } catch (e) {
      // The book's page is gone or in the bin. Forget it, so the next round makes a new one.
      if (!(e instanceof SendError) || (e.status !== 404 && e.status !== 400) || !pages.has(bookId)) throw e;
      lost.add(bookId);
    }
  }
  return sent;
}

// ===== Both =====

/** Highlights not sent yet, or changed since. */
const waiting = and(
  eq(annotations.kind, 'highlight'), sql`${annotations.quote} <> ''`, or(isNull(connectionItems.version), sql`${annotations.updatedAt} > ${connectionItems.version}`));
const itemsOf = (kind: Kind) => and(eq(connectionItems.itemId, annotations.id), eq(connectionItems.kind, kind));

/**
 * Sends one round. `auto` leaves it when the last round was under ten minutes ago or the key stopped working. Returns
 * null when there was nothing to do or another device is at it.
 */
export async function send(db: Db, env: Env, userId: string, kind: Kind, auto: boolean): Promise<{ sent: number; left: number } | null> {
  const [link] = await asUser(db, userId, (tx) =>
    tx
      .update(connections)
      .set({ busyUntil: sql`now() + interval '90 seconds'` })
      .where(
        and(
          eq(connections.kind, kind),
          or(isNull(connections.busyUntil), lt(connections.busyUntil, sql`now()`)),
          auto ? and(eq(connections.status, 'ok'), or(isNull(connections.sentAt), lt(connections.sentAt, sql`now() - interval '10 minutes'`))) : undefined,
        ),
      )
      .returning(),
  );
  if (!link) return null;
  const free = (values: Partial<typeof connections.$inferInsert>) => asUser(db, userId, (tx) => tx.update(connections).set({ busyUntil: null, ...values }).where(eq(connections.kind, kind)));
  const keep = async (done: Done[]) => {
    if (!done.length) return;
    await asUser(db, userId, (tx) =>
      tx
        .insert(connectionItems)
        .values(done.map((d) => ({ userId, kind, itemId: d.id, remoteId: d.remoteId ?? null, version: sql`${d.version}::timestamptz` as unknown as Date })))
        .onConflictDoUpdate({ target: [connectionItems.userId, connectionItems.kind, connectionItems.itemId], set: { version: sql`excluded.version`, remoteId: sql`excluded.remote_id` } }),
    );
  };
  const count = () => asReader(db, userId, (tx) => tx.select({ n: sql<number>`count(*)::int` }).from(annotations).innerJoin(books, eq(books.id, annotations.bookId)).leftJoin(connectionItems, itemsOf(kind)).where(waiting)).then((r) => r[0]!.n);
  try {
    const { marks, pages } = await asReader(db, userId, async (tx) => {
      const marks: Mark[] = await tx
        .select({
          id: annotations.id,
          bookId: annotations.bookId,
          title: books.title,
          authors: books.authors,
          quote: annotations.quote,
          note: annotations.note,
          label: annotations.label,
          color: annotations.color,
          locator: annotations.locator,
          progress: annotations.progress,
          createdAt: annotations.createdAt,
          version: sql<string>`${annotations.updatedAt}::text`,
          remoteId: connectionItems.remoteId,
        })
        .from(annotations)
        .innerJoin(books, eq(books.id, annotations.bookId))
        .leftJoin(connectionItems, itemsOf(kind))
        .where(waiting)
        .orderBy(asc(annotations.bookId), asc(annotations.progress), asc(annotations.createdAt))
        .limit(100);
      const ids = [...new Set(marks.map((m) => m.bookId))];
      const known = kind === 'notion' && ids.length ? await tx.select().from(connectionItems).where(and(eq(connectionItems.kind, kind), inArray(connectionItems.itemId, ids))) : [];
      return { marks, pages: new Map(known.flatMap((k) => (k.remoteId ? [[k.itemId, k.remoteId] as const] : []))) };
    });
    let sent = 0;
    if (marks.length) {
      const l: Link = { userId, kind, secret: await openSecret(env, secretId(userId, kind), link.secretEnc), target: link.target };
      if (kind === 'readwise') {
        await keep(await toReadwise(l, marks, env.APP_URL));
        sent = marks.length;
      } else {
        const lost = new Set<string>();
        sent = await toNotion(l, marks, env.APP_URL, pages, lost, keep);
        if (lost.size) {
          await asUser(db, userId, (tx) =>
            tx.delete(connectionItems).where(and(eq(connectionItems.kind, kind), or(inArray(connectionItems.itemId, [...lost]), inArray(connectionItems.itemId, tx.select({ id: annotations.id }).from(annotations).where(inArray(annotations.bookId, [...lost])))))),
          );
        }
      }
    }
    const left = await count();
    await free({ status: 'ok', message: null, sentAt: new Date() });
    return { sent, left };
  } catch (e) {
    await free(e instanceof SendError ? { status: e.refused ? 'failing' : 'ok', message: e.message, sentAt: link.sentAt } : {});
    throw e;
  }
}
