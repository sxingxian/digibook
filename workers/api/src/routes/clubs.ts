import { books, clubMembers, clubNotes, clubReports, clubs, readingProgress, users } from '@digibook/db';
import { and, asc, eq, gt, inArray, lt, sql } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { audit } from '../audit';
import { b64 } from '../crypto';
import { asReader, asSystem, asUser, type Tx } from '../db';
import { featureSettings, needFeature } from '../features';
import { fail, type AppEnv } from '../http';
import { limit } from '../limit';
import { planFor } from '../plan';

/**
 * Book clubs (/clubs). Everyone reads their own copy; the club holds only what people share. A note stays hidden, and is
 * not even sent, until the reader has been as far as the page it is about.
 */
type C = Context<AppEnv>;
const me = (c: C) => c.get('me')!.user;
const idOf = (c: C, name = 'id') => z.uuid().safeParse(c.req.param(name)).data ?? fail(404, 'not_found', 'Not found.');
async function json<T extends z.ZodType>(c: C, schema: T): Promise<z.infer<T>> {
  const parsed = schema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) fail(400, 'invalid', 'Check the fields and try again.');
  return parsed.data;
}

const MAX_PEOPLE = 12;
const MAX_CLUBS = 20;
const MAX_NOTES = 500;
export const MAX_QUOTED = 5000;
const LINK_DAYS = 7;

export const clubRoutes = new Hono<AppEnv>();
clubRoutes.use('*', async (c, next) => {
  if (c.get('surface') !== 'app') fail(404, 'not_found', 'Not found.');
  c.header('Cache-Control', 'no-store');
  // Starting one needs the feature (Plus). Taking part needs only that clubs are not switched off.
  if (((await featureSettings(c)).clubs ?? 'off') === 'off') fail(403, 'not_available', 'Book clubs are not available right now.');
  await next();
});

/** Called wherever a place in a book is saved: the furthest point counts, so going back to re-read hides nothing. */
export async function moveInClubs(tx: Tx, userId: string, bookId: string, progress: number) {
  await tx.update(clubMembers).set({ progress }).where(and(eq(clubMembers.userId, userId), eq(clubMembers.bookId, bookId), lt(clubMembers.progress, progress)));
}

const hash = async (code: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(code)));
const codeSchema = z.string().regex(/^[A-Za-z0-9_-]{22}$/);
async function newCode() {
  const code = b64(crypto.getRandomValues(new Uint8Array(16))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); // 128 bits
  return { code, codeHash: await hash(code), codeExpiresAt: new Date(Date.now() + LINK_DAYS * 86400_000) };
}

/** Members see each other by name, never by email address, so a name is asked for once. */
const nameField = z.string().trim().min(1).max(60).optional();
async function named(c: C, name: string | undefined) {
  const db = c.get('db');
  const [u] = await db.select({ name: users.name }).from(users).where(eq(users.id, me(c).id)).limit(1);
  if (u?.name) return;
  if (!name) fail(400, 'name', 'What should the club call you?');
  await db.update(users).set({ name }).where(eq(users.id, me(c).id));
}
/** The reader's own copy (or one shared in the family), and how far they are in it. */
async function copyOf(tx: Tx, userId: string, bookId: string) {
  const [book] = await tx
    .select({ id: books.id, title: books.title, authors: books.authors, progress: readingProgress.progress })
    .from(books)
    .leftJoin(readingProgress, and(eq(readingProgress.bookId, books.id), eq(readingProgress.userId, userId)))
    .where(and(eq(books.id, bookId), eq(books.status, 'ready')))
    .limit(1);
  if (!book) fail(404, 'not_found', 'That book is not in your library.');
  return book;
}

/** The club, for someone who is in it. */
async function clubOf(tx: Tx, id: string) {
  const [club] = await tx.select({ id: clubs.id, ownerId: clubs.ownerId, title: clubs.title, authors: clubs.authors }).from(clubs).where(eq(clubs.id, id)).limit(1);
  if (!club) fail(404, 'not_found', 'This club has ended, or you are no longer in it.');
  return club;
}
const people = (tx: Tx, ids: string[]) =>
  tx
    .select({ clubId: clubMembers.clubId, id: clubMembers.userId, name: users.name, progress: clubMembers.progress, bookId: clubMembers.bookId })
    .from(clubMembers)
    .innerJoin(users, eq(users.id, clubMembers.userId))
    .where(inArray(clubMembers.clubId, ids))
    .orderBy(asc(clubMembers.joinedAt));
/** Which copy someone reads is their own business. */
const shown = (userId: string) => (p: { id: string; name: string | null; progress: number }) => ({ id: p.id, name: p.name || 'A reader', progress: p.progress, you: p.id === userId });

clubRoutes.get('/', async (c) => {
  const user = me(c);
  return c.json(
    await asUser(c.get('db'), user.id, async (tx) => {
      const list = await tx.select({ id: clubs.id, title: clubs.title, authors: clubs.authors }).from(clubs).orderBy(asc(clubs.createdAt));
      const all = list.length ? await people(tx, list.map((x) => x.id)) : [];
      return {
        clubs: list.map((x) => {
          const members = all.filter((p) => p.clubId === x.id);
          return { ...x, bookId: members.find((p) => p.id === user.id)?.bookId ?? null, members: members.map(shown(user.id)) };
        }),
      };
    }),
  );
});

clubRoutes.post('/', async (c) => {
  const { bookId, name } = await json(c, z.object({ bookId: z.uuid(), name: nameField }));
  const user = me(c);
  const db = c.get('db');
  await needFeature(c, 'clubs');
  if (!(await planFor(db, user)).plus) fail(403, 'plus_only', 'Starting a club is part of Plus. Joining one is free.');
  await named(c, name);
  const link = await newCode();
  const book = await asReader(db, user.id, (tx) => copyOf(tx, user.id, bookId));
  const id = await asSystem(db, async (tx) => {
    const [n] = await tx.select({ n: sql<number>`count(*)::int` }).from(clubs).where(eq(clubs.ownerId, user.id));
    if ((n?.n ?? 0) >= MAX_CLUBS) fail(409, 'too_many', `You can run ${MAX_CLUBS} clubs at once. End one first.`);
    const [club] = await tx.insert(clubs).values({ ownerId: user.id, title: book.title, authors: book.authors, codeHash: link.codeHash, codeExpiresAt: link.codeExpiresAt }).returning({ id: clubs.id });
    await tx.insert(clubMembers).values({ clubId: club!.id, userId: user.id, bookId, progress: book.progress ?? 0 });
    return club!.id;
  });
  await audit(db, c.env, c.req.raw, user, 'club.start', { targetType: 'club', targetId: id });
  return c.json({ id, code: link.code, expiresAt: link.codeExpiresAt }, 201);
});

/** A link someone was given. Guesses are slow, and there are 2^128 of them. */
async function byCode(c: C, tx: Tx, code: string) {
  const [club] = await tx.select().from(clubs).where(and(eq(clubs.codeHash, await hash(code)), gt(clubs.codeExpiresAt, new Date()))).limit(1);
  return club ?? fail(404, 'link_over', 'This link has run out. Ask for a new one.');
}
const slow = (c: C) => limit(c.get('db'), `club-code:${me(c).id}`, 30, 600_000);

clubRoutes.post('/look', async (c) => {
  const { code } = await json(c, z.object({ code: codeSchema }));
  await slow(c);
  const user = me(c);
  return c.json(
    await asSystem(c.get('db'), async (tx) => {
      const club = await byCode(c, tx, code);
      const all = await people(tx, [club.id]);
      return { id: club.id, title: club.title, authors: club.authors, from: all.find((p) => p.id === club.ownerId)?.name || 'A reader', people: all.map((p) => ({ id: p.id, name: p.name || 'A reader' })), joined: all.some((p) => p.id === user.id) };
    }),
  );
});

clubRoutes.post('/join', async (c) => {
  const { code, bookId, name } = await json(c, z.object({ code: codeSchema, bookId: z.uuid().nullable(), name: nameField }));
  await slow(c);
  const user = me(c);
  const db = c.get('db');
  const book = bookId ? await asReader(db, user.id, (tx) => copyOf(tx, user.id, bookId)) : null;
  await named(c, name);
  const id = await asSystem(db, async (tx) => {
    const club = await byCode(c, tx, code);
    await tx.select({ id: clubs.id }).from(clubs).where(eq(clubs.id, club.id)).for('update'); // One at a time, so a full club stays at twelve.
    const all = await people(tx, [club.id]);
    if (all.some((p) => p.id === user.id)) return club.id;
    if (all.length >= MAX_PEOPLE) fail(409, 'full', `This club is full. It has ${MAX_PEOPLE} people.`);
    await tx.insert(clubMembers).values({ clubId: club.id, userId: user.id, bookId, progress: book?.progress ?? 0 });
    return club.id;
  });
  return c.json({ id }, 201);
});

clubRoutes.get('/:id', async (c) => {
  const id = idOf(c);
  const user = me(c);
  return c.json(
    await asUser(c.get('db'), user.id, async (tx) => {
      const club = await clubOf(tx, id);
      const members = await people(tx, [id]);
      const mine = members.find((p) => p.id === user.id)!;
      const far = sql`${clubNotes.progress} <= ${mine.progress} or ${clubNotes.userId} = ${user.id}`;
      const notes = await tx
        .select({ id: clubNotes.id, userId: clubNotes.userId, parentId: clubNotes.parentId, quote: clubNotes.quote, note: clubNotes.note, label: clubNotes.label, progress: clubNotes.progress, createdAt: clubNotes.createdAt })
        .from(clubNotes)
        // What someone reported is gone for them at once.
        .where(and(eq(clubNotes.clubId, id), sql`(${far})`, sql`not exists (select 1 from club_reports r where r.note_id = "club_notes"."id" and r.user_id = ${user.id})`))
        .orderBy(asc(clubNotes.createdAt));
      const [ahead] = await tx.select({ n: sql<number>`count(*)::int`, next: sql<number | null>`min(${clubNotes.progress})` }).from(clubNotes).where(and(eq(clubNotes.clubId, id), sql`${clubNotes.parentId} is null`, sql`not (${far})`));
      return {
        id,
        title: club.title,
        authors: club.authors,
        organiser: club.ownerId === user.id,
        bookId: mine.bookId,
        members: members.map(shown(user.id)),
        // Answers to a note that is hidden or reported go with it.
        notes: notes.filter((n) => !n.parentId || notes.some((p) => p.id === n.parentId)).map(({ userId, ...n }) => ({ ...n, by: userId })),
        ahead: ahead!.n,
        next: ahead!.next,
        quoted: { used: notes.filter((n) => n.userId === user.id).reduce((n, x) => n + x.quote.length, 0), max: MAX_QUOTED },
      };
    }),
  );
});

/** A new link. The one before stops working. */
clubRoutes.post('/:id/link', async (c) => {
  const id = idOf(c);
  const link = await newCode();
  const [row] = await asUser(c.get('db'), me(c).id, (tx) => tx.update(clubs).set({ codeHash: link.codeHash, codeExpiresAt: link.codeExpiresAt }).where(and(eq(clubs.id, id), eq(clubs.ownerId, me(c).id))).returning({ id: clubs.id }));
  if (!row) fail(404, 'not_found', 'Only the person who started the club can invite.');
  return c.json({ code: link.code, expiresAt: link.codeExpiresAt });
});

/** Which copy the reader reads along with. */
clubRoutes.put('/:id/book', async (c) => {
  const id = idOf(c);
  const { bookId } = await json(c, z.object({ bookId: z.uuid() }));
  const user = me(c);
  await asReader(c.get('db'), user.id, async (tx) => {
    await clubOf(tx, id);
    const book = await copyOf(tx, user.id, bookId);
    await tx.update(clubMembers).set({ bookId, progress: sql`greatest(${clubMembers.progress}, ${book.progress ?? 0}::real)` }).where(and(eq(clubMembers.clubId, id), eq(clubMembers.userId, user.id)));
  });
  return c.json({ ok: true });
});

clubRoutes.post('/:id/notes', async (c) => {
  const id = idOf(c);
  const input = await json(
    c,
    z
      .object({ id: z.uuid(), quote: z.string().trim().max(400).default(''), note: z.string().trim().max(1000).default(''), label: z.string().trim().max(300).default(''), progress: z.number().min(0).max(1).default(0), parentId: z.uuid().nullable().default(null) })
      .refine((n) => (n.parentId ? n.note && !n.quote : n.quote || n.note)),
  );
  const user = me(c);
  await limit(c.get('db'), `club-note:${user.id}`, 120, 3600_000);
  await asUser(c.get('db'), user.id, async (tx) => {
    await clubOf(tx, id);
    // The caps below count first and write after: one at a time for each person.
    await tx.select({ p: clubMembers.progress }).from(clubMembers).where(and(eq(clubMembers.clubId, id), eq(clubMembers.userId, user.id))).for('update');
    const [sum] = await tx.select({ n: sql<number>`count(*)::int`, quoted: sql<number>`coalesce(sum(length(${clubNotes.quote})), 0)::int` }).from(clubNotes).where(and(eq(clubNotes.clubId, id), eq(clubNotes.userId, user.id)));
    if (sum!.n >= MAX_NOTES) fail(409, 'too_many', `You have shared ${MAX_NOTES} notes in this club. Delete some first.`);
    if (sum!.quoted + input.quote.length > MAX_QUOTED) fail(409, 'quoted', `You have shared about ${MAX_QUOTED} characters of this book, the most a club allows. A note without a quote still works.`);
    let { progress, label } = input;
    if (input.parentId) {
      const [mine] = await tx.select({ progress: clubMembers.progress }).from(clubMembers).where(and(eq(clubMembers.clubId, id), eq(clubMembers.userId, user.id)));
      const [parent] = await tx.select({ progress: clubNotes.progress, label: clubNotes.label, by: clubNotes.userId, parentId: clubNotes.parentId }).from(clubNotes).where(and(eq(clubNotes.id, input.parentId), eq(clubNotes.clubId, id))).limit(1);
      if (!parent || parent.parentId || (parent.progress > mine!.progress && parent.by !== user.id)) fail(404, 'not_found', 'That note is gone.');
      ({ progress, label } = parent);
    }
    await tx.insert(clubNotes).values({ ...input, progress, label, clubId: id, userId: user.id }).onConflictDoNothing({ target: clubNotes.id }); // Sent twice is one note.
  });
  return c.json({ id: input.id }, 201);
});

/** One's own note, or any note for the person who started the club. */
clubRoutes.delete('/:id/notes/:note', async (c) => {
  const [row] = await asUser(c.get('db'), me(c).id, (tx) => tx.delete(clubNotes).where(and(eq(clubNotes.id, idOf(c, 'note')), eq(clubNotes.clubId, idOf(c)))).returning({ id: clubNotes.id }));
  if (!row) fail(404, 'not_found', 'Not found.');
  return c.json({ ok: true });
});

/** Staff look at it (Admin, Clubs). For the person who reported it, it is gone now. */
clubRoutes.post('/:id/notes/:note/report', async (c) => {
  const [id, noteId] = [idOf(c), idOf(c, 'note')];
  const user = me(c);
  await limit(c.get('db'), `club-report:${user.id}`, 30, 86400_000);
  await asUser(c.get('db'), user.id, async (tx) => {
    const [note] = await tx.select({ id: clubNotes.id }).from(clubNotes).where(and(eq(clubNotes.id, noteId), eq(clubNotes.clubId, id))).limit(1);
    if (!note) fail(404, 'not_found', 'Not found.');
    await tx.insert(clubReports).values({ noteId, userId: user.id }).onConflictDoNothing();
  });
  return c.json({ ok: true });
});

/** Leaving, or being taken out by the person who started it. The link changes too, so the way back in is closed. */
clubRoutes.delete('/:id/members/:user', async (c) => {
  const [id, who] = [idOf(c), idOf(c, 'user')];
  const user = me(c);
  await asUser(c.get('db'), user.id, async (tx) => {
    const club = await clubOf(tx, id);
    if (who === club.ownerId) fail(409, 'owner', 'You started this club. End it instead.');
    const [row] = await tx.delete(clubMembers).where(and(eq(clubMembers.clubId, id), eq(clubMembers.userId, who))).returning({ id: clubMembers.userId });
    if (!row) fail(404, 'not_found', 'Not found.');
    if (who !== user.id) await tx.update(clubs).set({ codeHash: null, codeExpiresAt: null }).where(eq(clubs.id, id));
  });
  return c.json({ ok: true });
});

clubRoutes.delete('/:id', async (c) => {
  const id = idOf(c);
  const [row] = await asUser(c.get('db'), me(c).id, (tx) => tx.delete(clubs).where(and(eq(clubs.id, id), eq(clubs.ownerId, me(c).id))).returning({ id: clubs.id }));
  if (!row) fail(404, 'not_found', 'Not found.');
  await audit(c.get('db'), c.env, c.req.raw, me(c), 'club.end', { targetType: 'club', targetId: id });
  return c.json({ ok: true });
});
