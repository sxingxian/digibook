import { annotations, books, catalogues, clubMembers, clubNotes, collectionBooks, collections, connections, familyMembers, readingDays, readingProgress, savedWords, sessions, storageSources, subscriptions, users } from '@digibook/db';
import { and, desc, eq, gt, isNull, or, isNotNull } from 'drizzle-orm';
import { forgetEditions, isAuthor } from './editions';
import { Hono } from 'hono';
import { z } from 'zod';
import { audit } from '../audit';
import { asSystem, asUser } from '../db';
import { fail, type AppEnv } from '../http';
import { planFor, subscriptionActive } from '../plan';
import { featuresFor } from '../features';
import { toolsFor } from './help';
import { isFresh } from '../policy';
import { driverFor } from '../storage';
import { stripe, StripeError } from '../stripe';

export const meRoutes = new Hono<AppEnv>();

// Read from the database, not the session cookie cache, so a theme or name saved on another device shows at once.
meRoutes.get('/', async (c) => {
  const db = c.get('db');
  const [user] = await db
    .select({ id: users.id, email: users.email, name: users.name, role: users.role, theme: users.theme, readingPrefs: users.readingPrefs })
    .from(users)
    .where(eq(users.id, c.get('me')!.user.id))
    .limit(1);
  if (!user) fail(401, 'signed_out', 'Please sign in.');
  const plan = c.get('surface') === 'app' ? await planFor(db, user) : null;
  // Highlights go to Readwise or Notion when the app opens and a book closes, so it needs to know whether to ask.
  const sends = c.get('surface') === 'app' && (await asUser(db, user.id, (tx) => tx.select({ kind: connections.kind }).from(connections).limit(1))).length > 0;
  const { translate, ai } = plan ? await toolsFor(c, user.role, plan) : { translate: false, ai: false };
  const features = plan ? await featuresFor(c, user.role, plan) : [];
  // In a family, or invited to one: the app shows the family page whoever organises it.
  const family = plan
    ? await asSystem(db, (tx) =>
        tx.select({ ownerId: familyMembers.ownerId, userId: familyMembers.userId }).from(familyMembers).where(or(eq(familyMembers.ownerId, user.id), eq(familyMembers.userId, user.id), and(eq(familyMembers.email, user.email), isNull(familyMembers.userId), gt(familyMembers.expiresAt, new Date())))),
      )
    : [];
  const invited = family.length > 0 && family.every((f) => !f.userId && f.ownerId !== user.id);
  // In a club someone else started: the app shows clubs, whoever may start one.
  const clubs = plan ? (await asUser(db, user.id, (tx) => tx.select({ id: clubMembers.clubId }).from(clubMembers).where(eq(clubMembers.userId, user.id)).limit(1))).length > 0 : false;
  const author = features.includes('authors') && (await isAuthor(c));
  return c.json({ user: { ...user, sends, tools: { translate, ai }, features, clubs, author, family: family.length > 0, invited }, plan });
});

/** Reading defaults for the EPUB reader. Only known keys with sane values are kept. */
const readingPrefs = z
  .object({
    theme: z.enum(['cover', 'paper', 'sepia', 'night', 'black']),
    size: z.number().int().min(12).max(36),
    spacing: z.number().min(1).max(2.5),
    font: z.enum(['book', 'literata', 'garamond', 'source', 'inter', 'atkinson']),
    flow: z.enum(['paginated', 'scrolled']),
    /** Space beside the text, as a share of the page. */
    margin: z.number().int().min(2).max(24),
    justify: z.boolean(),
    hyphens: z.boolean(),
    /** Keep the screen on while a book is open. */
    awake: z.boolean(),
    /** The app takes its colours from the cover of the book being read. */
    coverColor: z.boolean(),
    /** Count time spent reading. Missing: yes. */
    clock: z.boolean(),
  })
  .partial()
  .strict();

const patch = z
  .object({
    name: z.string().trim().max(120).optional(),
    theme: z.enum(['system', 'light', 'dark']).optional(),
    readingPrefs: readingPrefs.optional(),
  })
  .strict();

meRoutes.patch('/', async (c) => {
  const body = patch.safeParse(await c.req.json().catch(() => null));
  if (!body.success) fail(400, 'invalid', 'Check the fields and try again.');
  await c.get('db').update(users).set(body.data).where(eq(users.id, c.get('me')!.user.id));
  return c.json({ ok: true });
});

// ===== Sessions on this site =====

meRoutes.get('/sessions', async (c) => {
  const me = c.get('me')!;
  const rows = await c
    .get('db')
    .select({ id: sessions.id, userAgent: sessions.userAgent, createdAt: sessions.createdAt, updatedAt: sessions.updatedAt })
    .from(sessions)
    .where(and(eq(sessions.userId, me.user.id), eq(sessions.surface, c.get('surface') === 'admin' ? 'admin' : 'app')))
    .orderBy(desc(sessions.updatedAt))
    .limit(50);
  return c.json({ sessions: rows.map((s) => ({ ...s, userAgent: s.userAgent?.slice(0, 300) ?? null, current: s.id === me.session.id })) });
});

meRoutes.delete('/sessions/:id', async (c) => {
  const id = z.uuid().safeParse(c.req.param('id')).data ?? fail(404, 'not_found', 'Not found.');
  const me = c.get('me')!;
  if (id === me.session.id) fail(400, 'current', 'Use Sign out to end this session.');
  const [gone] = await c.get('db').delete(sessions).where(and(eq(sessions.id, id), eq(sessions.userId, me.user.id))).returning({ id: sessions.id });
  if (!gone) fail(404, 'not_found', 'That session has already ended.');
  return c.json({ ok: true });
});

// ===== Your data =====

/** Everything digibook keeps about the reader, as JSON. Book files are downloaded one by one from each book's details. */
meRoutes.get('/export', async (c) => {
  if (c.get('surface') !== 'app') fail(404, 'not_found', 'Not found.');
  const me = c.get('me')!.user;
  const db = c.get('db');
  const [account] = await db.select({ email: users.email, name: users.name, theme: users.theme, readingPrefs: users.readingPrefs, createdAt: users.createdAt }).from(users).where(eq(users.id, me.id));
  const data = await asUser(db, me.id, async (tx) => ({
    books: await tx
      .select({ id: books.id, title: books.title, authors: books.authors, format: books.format, language: books.language, series: books.series, seriesIndex: books.seriesIndex, readingStatus: books.readingStatus, sizeBytes: books.sizeBytes, addedAt: books.createdAt, storage: storageSources.name, position: readingProgress.locator, progress: readingProgress.progress })
      .from(books)
      .innerJoin(storageSources, eq(storageSources.id, books.sourceId))
      .leftJoin(readingProgress, and(eq(readingProgress.bookId, books.id), eq(readingProgress.userId, me.id)))
      .where(eq(books.status, 'ready')),
    notes: await tx.select().from(annotations),
    readingTime: await tx.select({ day: readingDays.day, bookId: readingDays.bookId, seconds: readingDays.seconds }).from(readingDays),
    clubNotes: await tx.select({ clubId: clubNotes.clubId, quote: clubNotes.quote, note: clubNotes.note, label: clubNotes.label, createdAt: clubNotes.createdAt }).from(clubNotes).where(eq(clubNotes.userId, me.id)),
    words: await tx.select({ word: savedWords.word, meaning: savedWords.meaning, sentence: savedWords.sentence, language: savedWords.language, bookId: savedWords.bookId, due: savedWords.due, savedAt: savedWords.createdAt }).from(savedWords),
    catalogues: await tx.select({ name: catalogues.name, url: catalogues.url }).from(catalogues),
    connections: await tx.select({ kind: connections.kind, since: connections.createdAt }).from(connections),
    collections: await tx.select({ id: collections.id, name: collections.name }).from(collections),
    collectionBooks: await tx.select({ collectionId: collectionBooks.collectionId, bookId: collectionBooks.bookId }).from(collectionBooks),
  }));
  const plan = await planFor(db, me);
  const body = JSON.stringify({ exportedAt: new Date().toISOString(), account, plan: { status: plan.status, name: plan.planName }, ...data }, null, 2);
  return new Response(body, {
    headers: { 'Content-Type': 'application/json', 'Content-Disposition': `attachment; filename="digibook-export-${new Date().toISOString().slice(0, 10)}.json"`, 'Cache-Control': 'no-store' },
  });
});

/** Most files a request removes from a reader's own S3 storage (each is one outbound request; Workers allow 50). */
const OWN_DELETE_LIMIT = 40;

/**
 * Deletes the account: hosted files, files on the reader's own storage (as many as one request allows; the rest are
 * unreadable ciphertext, since the keys go with the account), the Plus subscription, then every row.
 */
meRoutes.post('/delete', async (c) => {
  if (c.get('surface') !== 'app') fail(404, 'not_found', 'Not found.');
  const me = c.get('me')!;
  const parsed = z.object({ email: z.string().trim().toLowerCase() }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success || parsed.data.email !== me.user.email.toLowerCase()) fail(400, 'confirm', 'Type your email address exactly to confirm.');
  if (me.user.role === 'owner') fail(403, 'owner', 'The owner account cannot be deleted from the app.');
  if (!isFresh(new Date(me.session.createdAt))) fail(403, 'reauth_required', 'For your safety, sign in again, then delete your account within 15 minutes.');
  const db = c.get('db');

  const [sub] = await db.select().from(subscriptions).where(eq(subscriptions.userId, me.user.id)).limit(1);
  if (sub?.stripeSubscriptionId && subscriptionActive(sub.status, sub.currentPeriodEnd)) {
    try {
      await stripe(c.env, 'DELETE', `subscriptions/${sub.stripeSubscriptionId}`);
    } catch (err) {
      if (err instanceof StripeError) fail(503, 'billing_unavailable', 'We could not cancel your Plus plan, so nothing was deleted. Try again in a moment.');
      throw err;
    }
  }

  const files = await asUser(db, me.user.id, (tx) =>
    tx.select({ key: books.objectKey, uploadId: books.uploadId, source: storageSources }).from(books).innerJoin(storageSources, eq(storageSources.id, books.sourceId)).where(or(isNull(books.editionId), isNotNull(books.uploadId))),
  );
  const hosted = files.filter((f) => f.source.kind === 'r2');
  for (let i = 0; i < hosted.length; i += 1000) await c.env.BOOKS.delete(hosted.slice(i, i + 1000).map((f) => f.key));
  let leftOnOwnStorage = 0;
  let own = 0;
  for (const f of files.filter((f) => f.source.kind !== 'r2')) {
    if (own++ >= OWN_DELETE_LIMIT) {
      leftOnOwnStorage++;
      continue;
    }
    try {
      const d = await driverFor(c.env, f.source);
      await (f.uploadId ? d.abort(f.key, f.uploadId) : d.remove(f.key));
    } catch {
      leftOnOwnStorage++;
    }
  }

  // Published books that readers have stay, without a name. The ones nobody else has go, once the author's own copies have.
  const published = await asSystem(db, async (tx) => {
    await tx.delete(books).where(and(eq(books.ownerId, me.user.id), isNotNull(books.editionId)));
    return forgetEditions(tx, me.user.id);
  });
  if (published.length) await c.env.BOOKS.delete(published);
  await db.delete(users).where(eq(users.id, me.user.id));
  await audit(db, c.env, c.req.raw, { id: me.user.id, role: me.user.role }, 'account.delete', {
    targetType: 'user',
    targetId: me.user.id,
    metadata: { files: files.length, leftOnOwnStorage },
  });
  return c.json({ ok: true, leftOnOwnStorage });
});
