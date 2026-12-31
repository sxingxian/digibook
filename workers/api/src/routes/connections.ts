import { connections, koreaderLinks, koreaderProgress } from '@digibook/db';
import { eq, sql } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { audit } from '../audit';
import { sealSecret } from '../crypto';
import { asUser } from '../db';
import { fail, type AppEnv } from '../http';
import { limit } from '../limit';
import { checkNotion, checkReadwise, KINDS, notionPage, secretId, send, SendError, type Kind } from '../send';
import { linkKoreader } from './koreader';

/** Settings, Connections (/connections). Keys are sealed before they are stored and never leave the API again. */
type C = Context<AppEnv>;
const me = (c: C) => c.get('me')!.user;
const kindOf = (c: C): Kind => KINDS.find((k) => k === c.req.param('kind')) ?? fail(404, 'not_found', 'Not found.');

export const connectionRoutes = new Hono<AppEnv>();
connectionRoutes.use('*', async (c, next) => {
  if (c.get('surface') !== 'app') fail(404, 'not_found', 'Not found.');
  await next();
});

connectionRoutes.get('/', async (c) => {
  const db = c.get('db');
  const rows = await asUser(db, me(c).id, (tx) => tx.select({ kind: connections.kind, targetName: connections.targetName, status: connections.status, message: connections.message, sentAt: connections.sentAt }).from(connections));
  const [ko] = await db.select({ username: koreaderLinks.username, device: koreaderLinks.device, seenAt: koreaderLinks.seenAt }).from(koreaderLinks).where(eq(koreaderLinks.userId, me(c).id));
  return c.json({ readwise: rows.find((r) => r.kind === 'readwise') ?? null, notion: rows.find((r) => r.kind === 'notion') ?? null, koreader: ko ?? null });
});

const token = z.string().trim().regex(/^[\x21-\x7e]{10,300}$/);
connectionRoutes.put('/:kind{readwise|notion}', async (c) => {
  const kind = kindOf(c);
  const user = me(c);
  const db = c.get('db');
  const input = z.object({ token, page: z.string().max(1000).optional() }).safeParse(await c.req.json().catch(() => null));
  if (!input.success) fail(400, 'invalid', 'Paste the whole key.');
  const page = kind === 'notion' ? (notionPage(input.data.page ?? '') ?? fail(400, 'invalid_page', 'Paste the address of a Notion page.')) : null;
  await limit(db, `connect:${user.id}`, 20, 3600_000);
  let name: string | null = null;
  try {
    if (kind === 'readwise') await checkReadwise(input.data.token);
    else name = await checkNotion(input.data.token, page!);
  } catch (e) {
    if (!(e instanceof SendError)) throw e;
    if (e.status === 401) fail(400, 'wrong_key', `${kind === 'readwise' ? 'Readwise' : 'Notion'} didn't accept that key.`);
    if (e.status === 404 || e.status === 403) fail(400, 'no_page', "The connection can't see that page yet. In Notion, open the page's menu, choose Connections and add it.");
    fail(503, 'unavailable', e.message);
  }
  // Connecting again starts over: another account there has none of the highlights yet.
  const secretEnc = await sealSecret(c.env, secretId(user.id, kind), input.data.token);
  await asUser(db, user.id, async (tx) => {
    await tx.delete(connections).where(eq(connections.kind, kind));
    await tx.insert(connections).values({ userId: user.id, kind, secretEnc, target: page, targetName: name });
  });
  await audit(db, c.env, c.req.raw, { id: user.id, role: user.role }, 'connection.add', { targetType: 'connection', targetId: kind });
  return c.json({ ok: true, targetName: name }, 201);
});

connectionRoutes.delete('/:kind{readwise|notion}', async (c) => {
  const kind = kindOf(c);
  const user = me(c);
  await asUser(c.get('db'), user.id, (tx) => tx.delete(connections).where(eq(connections.kind, kind)));
  await audit(c.get('db'), c.env, c.req.raw, { id: user.id, role: user.role }, 'connection.remove', { targetType: 'connection', targetId: kind });
  return c.json({ ok: true });
});

/** One round of up to 100. The app asks again while some are left. */
connectionRoutes.post('/:kind{readwise|notion}/send', async (c) => {
  const user = me(c);
  await limit(c.get('db'), `send:${user.id}`, 200, 3600_000);
  try {
    return c.json((await send(c.get('db'), c.env, user.id, kindOf(c), false)) ?? fail(409, 'busy', 'Already sending. Give it a minute.'));
  } catch (e) {
    if (e instanceof SendError) fail(503, 'send_failed', e.message);
    throw e;
  }
});

/** Asked for quietly when the app opens or a book is closed. What goes wrong shows in Settings. */
connectionRoutes.post('/auto', async (c) => {
  const user = me(c);
  for (const kind of KINDS) await send(c.get('db'), c.env, user.id, kind, true).catch((e) => e instanceof SendError || console.error(JSON.stringify({ msg: 'send', kind, error: String(e) })));
  return c.json({ ok: true });
});

connectionRoutes.post('/koreader', async (c) => {
  const user = me(c);
  await limit(c.get('db'), `connect:${user.id}`, 20, 3600_000);
  const made = await linkKoreader(c);
  await audit(c.get('db'), c.env, c.req.raw, { id: user.id, role: user.role }, 'connection.add', { targetType: 'connection', targetId: 'koreader' });
  return c.json(made, 201); // The password is shown once.
});
connectionRoutes.delete('/koreader', async (c) => {
  const user = me(c);
  await c.get('db').delete(koreaderLinks).where(eq(koreaderLinks.userId, user.id));
  await asUser(c.get('db'), user.id, (tx) => tx.delete(koreaderProgress).where(sql`true`));
  await audit(c.get('db'), c.env, c.req.raw, { id: user.id, role: user.role }, 'connection.remove', { targetType: 'connection', targetId: 'koreader' });
  return c.json({ ok: true });
});
