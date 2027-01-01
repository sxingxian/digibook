import { appSettings, books, familyMembers, familyShares, invites, users } from '@digibook/db';
import { and, eq, gt, inArray, isNull, or, sql } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { audit } from '../audit';
import { asSystem, asUser } from '../db';
import { linkEmail, sendEmail } from '../email';
import { familyOpen, needFeature } from '../features';
import { fail, type AppEnv } from '../http';
import { limit } from '../limit';
import { planFor } from '../plan';

/**
 * The family library (/family). An invitation has no code in it: it belongs to an email address, and only the person
 * signed in with that address (proven by the sign-in code) sees it and can accept it. So a forwarded email opens nothing.
 */
type C = Context<AppEnv>;
const me = (c: C) => c.get('me')!.user;
const idOf = (c: C) => z.uuid().safeParse(c.req.param('id')).data ?? fail(404, 'not_found', 'Not found.');

export const familyRoutes = new Hono<AppEnv>();
familyRoutes.use('*', async (c, next) => {
  if (c.get('surface') !== 'app') fail(404, 'not_found', 'Not found.');
  c.header('Cache-Control', 'no-store');
  await next();
});

/** People an organiser can invite; with them it makes six. */
export const MAX_MEMBERS = 5;
const DAYS = 7;

const called = (u: { name: string | null; email: string }) => u.name || u.email;

/** Everything about one reader's family: the one they organise, the one they are in, and invitations to them. */
familyRoutes.get('/', async (c) => {
  const user = me(c);
  const rows = await asSystem(c.get('db'), (tx) =>
    tx
      .select({ id: familyMembers.id, ownerId: familyMembers.ownerId, userId: familyMembers.userId, email: familyMembers.email, expiresAt: familyMembers.expiresAt, name: users.name, books: sql<number>`(select count(*)::int from family_shares s where s.member_id = "family_members"."id")` })
      .from(familyMembers)
      .leftJoin(users, eq(users.id, familyMembers.userId))
      .where(or(eq(familyMembers.ownerId, user.id), eq(familyMembers.userId, user.id), and(eq(familyMembers.email, user.email), isNull(familyMembers.userId), gt(familyMembers.expiresAt, new Date()))))
      .orderBy(familyMembers.createdAt),
  );
  const theirs = rows.filter((r) => r.ownerId !== user.id);
  const owners = theirs.length ? await c.get('db').select({ id: users.id, role: users.role, name: users.name, email: users.email }).from(users).where(inArray(users.id, theirs.map((r) => r.ownerId))) : [];
  const from = (r: { ownerId: string }) => owners.find((o) => o.id === r.ownerId)!;
  const joined = theirs.find((r) => r.userId === user.id);
  return c.json({
    members: rows.filter((r) => r.ownerId === user.id).map((r) => ({ id: r.id, name: r.name || r.email, email: r.email, joined: Boolean(r.userId), expiresAt: r.expiresAt, books: r.books })),
    member: joined ? { id: joined.id, organiser: called(from(joined)), books: joined.books, open: await familyOpen(c, from(joined)) } : null,
    invitations: joined ? [] : theirs.map((r) => ({ id: r.id, organiser: called(from(r)), email: from(r).email })),
    max: MAX_MEMBERS,
  });
});

familyRoutes.post('/members', async (c) => {
  const parsed = z.object({ email: z.email().max(254).transform((e) => e.toLowerCase()) }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) fail(400, 'invalid', 'Enter a full email address.');
  const { email } = parsed.data;
  const user = me(c);
  const db = c.get('db');
  await needFeature(c, 'family');
  if (!(await planFor(db, user)).plus) fail(403, 'plus_only', 'Starting a family is part of Plus.');
  if (email === user.email.toLowerCase()) fail(400, 'invalid', 'That is your own address. You are in already.');
  await limit(db, `family:${user.id}`, 10, 86400_000, 'You can send 10 invitations a day. Try again tomorrow.');

  const id = await asUser(db, user.id, async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`family:${user.id}`}))`); // Two at once can't both take the last place.
    const rows = await tx.select().from(familyMembers);
    if (rows.some((r) => r.userId === user.id)) fail(409, 'in_family', 'You are in a family already. Leave it first to start your own.');
    if (rows.some((r) => r.email.toLowerCase() === email && (r.userId || r.expiresAt > new Date()))) fail(409, 'exists', 'You have invited this person already.');
    // An invitation that ran out makes room, and can be sent again.
    await tx.delete(familyMembers).where(and(eq(familyMembers.email, email), isNull(familyMembers.userId)));
    if (rows.filter((r) => r.email.toLowerCase() !== email).length >= MAX_MEMBERS) fail(409, 'full', `A family has ${MAX_MEMBERS + 1} places. Remove someone first.`);
    const [row] = await tx.insert(familyMembers).values({ ownerId: user.id, email, expiresAt: new Date(Date.now() + DAYS * 86400_000) }).returning({ id: familyMembers.id });
    return row!.id;
  });

  // Where new accounts need an invitation, this is one. When an admin has closed sign-up, it stays closed.
  const [settings] = await db.select({ mode: appSettings.signupMode }).from(appSettings).limit(1);
  const [known] = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
  if (!known && settings?.mode === 'invite') {
    const [open] = await db.select({ id: invites.id }).from(invites).where(and(eq(invites.email, email), isNull(invites.usedAt), gt(invites.expiresAt, new Date()))).limit(1);
    if (!open) await db.insert(invites).values({ email, invitedBy: user.id, expiresAt: new Date(Date.now() + DAYS * 86400_000) }).onConflictDoNothing();
  }
  const heading = 'You are invited to a family library';
  const mail = linkEmail({
    heading,
    body: `${called(user)} (${user.email}) wants to share books with you on digibook. Sign in with this email address, then accept the invitation. It lasts ${DAYS} days.`,
    button: 'Open digibook',
    url: `${c.env.APP_URL}/settings#family`,
    footer: "If you don't know this person, you can ignore this email. Nothing happens unless you accept.",
  });
  let sent = true;
  await sendEmail(c.env, { to: email, subject: heading, ...mail }).catch(() => (sent = false));
  await audit(db, c.env, c.req.raw, user, 'family.invite', { targetType: 'family', targetId: id });
  return c.json({ id, sent }, 201);
});

familyRoutes.post('/members/:id/accept', async (c) => {
  const id = idOf(c);
  const user = me(c);
  await asSystem(c.get('db'), async (tx) => {
    const [mine] = await tx.select({ id: familyMembers.id }).from(familyMembers).where(or(eq(familyMembers.ownerId, user.id), eq(familyMembers.userId, user.id))).limit(1);
    if (mine) fail(409, 'in_family', 'You have a family already. Leave it, or remove everyone from it, then accept.');
    const [row] = await tx
      .update(familyMembers)
      .set({ userId: user.id, joinedAt: new Date() })
      .where(and(eq(familyMembers.id, id), eq(familyMembers.email, user.email), isNull(familyMembers.userId), gt(familyMembers.expiresAt, new Date())))
      .returning({ id: familyMembers.id });
    if (!row) fail(404, 'not_found', 'This invitation is no longer open. Ask for a new one.');
  });
  await audit(c.get('db'), c.env, c.req.raw, user, 'family.join', { targetType: 'family', targetId: id });
  return c.json({ ok: true });
});

/** The organiser takes someone out, or the person leaves or says no. What was shared with them closes at once. */
familyRoutes.delete('/members/:id', async (c) => {
  const id = idOf(c);
  const user = me(c);
  const db = c.get('db');
  const [row] = await asSystem(db, (tx) =>
    tx
      .delete(familyMembers)
      .where(and(eq(familyMembers.id, id), or(eq(familyMembers.ownerId, user.id), eq(familyMembers.userId, user.id), and(eq(familyMembers.email, user.email), isNull(familyMembers.userId)))))
      .returning({ email: familyMembers.email, ownerId: familyMembers.ownerId, userId: familyMembers.userId }),
  );
  if (!row) fail(404, 'not_found', 'Not found.');
  if (!row.userId) await db.delete(invites).where(and(eq(invites.email, row.email), eq(invites.invitedBy, row.ownerId), isNull(invites.usedAt)));
  await audit(db, c.env, c.req.raw, user, 'family.remove', { targetType: 'family', targetId: id });
  return c.json({ ok: true });
});

/** Who may read one of the organiser's books. */
familyRoutes.get('/books/:id', async (c) => {
  const id = idOf(c);
  const rows = await asUser(c.get('db'), me(c).id, (tx) => tx.select({ id: familyShares.memberId }).from(familyShares).where(and(eq(familyShares.bookId, id), eq(familyShares.ownerId, me(c).id))));
  return c.json({ members: rows.map((r) => r.id) });
});

familyRoutes.put('/books/:id/:member', async (c) => {
  const bookId = idOf(c);
  const memberId = z.uuid().safeParse(c.req.param('member')).data ?? fail(404, 'not_found', 'Not found.');
  const { on } = z.object({ on: z.boolean() }).safeParse(await c.req.json().catch(() => null)).data ?? fail(400, 'invalid', 'Check the fields and try again.');
  const user = me(c);
  if (on) await needFeature(c, 'family');
  await asUser(c.get('db'), user.id, async (tx) => {
    const [book] = await tx.select({ id: books.id }).from(books).where(and(eq(books.id, bookId), eq(books.status, 'ready'))).limit(1);
    const [member] = await tx.select({ id: familyMembers.id }).from(familyMembers).where(and(eq(familyMembers.id, memberId), eq(familyMembers.ownerId, user.id))).limit(1);
    if (!book || !member) fail(404, 'not_found', 'Not found.');
    if (on) await tx.insert(familyShares).values({ bookId, memberId, ownerId: user.id }).onConflictDoNothing();
    else await tx.delete(familyShares).where(and(eq(familyShares.bookId, bookId), eq(familyShares.memberId, memberId)));
  });
  return c.json({ ok: true });
});
