import { books, storageSources } from '@digibook/db';
import { and, eq, isNotNull, sql } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { audit } from '../audit';
import { sealSecret } from '../crypto';
import { asUser } from '../db';
import { fail, type AppEnv } from '../http';
import { driverFor, s3Driver, StorageError, testDriver } from '../storage';
import { hostedAccess } from '../plan';

const MAX_SOURCES = 5;

type C = Context<AppEnv>;
const me = (c: C) => c.get('me')!.user;

export const storageRoutes = new Hono<AppEnv>();

storageRoutes.use('*', async (c, next) => {
  if (c.get('surface') !== 'app') fail(404, 'not_found', 'Not found.');
  await next();
});

storageRoutes.get('/', async (c) => {
  const user = me(c);
  const result = await asUser(c.get('db'), user.id, async (tx) => {
    const rows = await tx
      .select({
        id: storageSources.id,
        kind: storageSources.kind,
        name: storageSources.name,
        endpoint: storageSources.endpoint,
        bucket: storageSources.bucket,
        status: storageSources.status,
        lastCheckAt: storageSources.lastCheckAt,
        books: sql<number>`(select count(*)::int from books b where b.source_id = "storage_sources"."id" and b.status = 'ready')`,
        bytes: sql<number>`(select coalesce(sum(b.size_bytes), 0)::float8 from books b where b.source_id = "storage_sources"."id" and b.status = 'ready')`,
      })
      .from(storageSources)
      .orderBy(sql`${storageSources.ownerId} is not null`, storageSources.createdAt);
    const hosted = await hostedAccess(tx, user);
    return { sources: rows.map((r) => ({ ...r, usable: r.kind !== 'r2' || hosted.allowed })), hosted };
  });
  return c.json(result);
});

/**
 * Only public HTTPS hostnames: no IP addresses, no localhost, no digibook hosts. Workers can't reach private networks,
 * and this keeps a source from pointing the API at anything that isn't an S3 endpoint the reader controls.
 */
export function endpointOk(raw: string): string | null {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase();
  if (u.protocol !== 'https:' || u.username || u.password || u.search || u.hash || (u.pathname !== '/' && u.pathname !== '')) return null;
  if (!host.includes('.') || /^[\d.]+$/.test(host) || host.startsWith('[') || host.endsWith('.local') || host.endsWith('.internal') || host === 'localhost') return null;
  if (host === 'midnightpoetry.studio' || host.endsWith('.midnightpoetry.studio')) return null;
  return u.origin;
}

const addSchema = z.object({
  name: z.string().trim().min(1).max(80),
  endpoint: z.string().max(300),
  bucket: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/),
  region: z.string().trim().toLowerCase().regex(/^[a-z0-9-]{1,40}$/).default('auto'),
  accessKeyId: z.string().trim().min(3).max(200),
  secretAccessKey: z.string().trim().min(8).max(200),
});

storageRoutes.post('/', async (c) => {
  const parsed = addSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) fail(400, 'invalid', 'Check the fields and try again. Bucket names use lower-case letters, digits, dots and dashes.');
  const input = parsed.data;
  const endpoint = endpointOk(input.endpoint);
  if (!endpoint) fail(400, 'invalid_endpoint', 'Use the https:// address of your S3 endpoint or tunnel hostname, with no path.');
  const user = me(c);
  const db = c.get('db');
  const [count] = await asUser(db, user.id, (tx) =>
    tx.select({ n: sql<number>`count(*)::int` }).from(storageSources).where(isNotNull(storageSources.ownerId)),
  );
  if ((count?.n ?? 0) >= MAX_SOURCES) fail(409, 'too_many_sources', `You can connect up to ${MAX_SOURCES} storage sources.`);

  // Write, read back and delete a test file before anything is saved.
  try {
    await testDriver(s3Driver({ endpoint, bucket: input.bucket, region: input.region, accessKeyId: input.accessKeyId, secretAccessKey: input.secretAccessKey }));
  } catch (err) {
    if (err instanceof StorageError) fail(400, 'storage_test_failed', `${err.message} Check the address, bucket and key, and that the key can write, read and delete in that bucket.`);
    throw err;
  }
  const id = crypto.randomUUID();
  await asUser(db, user.id, async (tx) => {
    await tx.insert(storageSources).values({
      id,
      ownerId: user.id,
      kind: 's3',
      name: input.name,
      endpoint,
      bucket: input.bucket,
      region: input.region,
      accessKeyId: input.accessKeyId,
      secretEnc: await sealSecret(c.env, id, input.secretAccessKey),
      lastCheckAt: new Date(),
    });
  });
  await audit(db, c.env, c.req.raw, { id: user.id, role: user.role }, 'storage.add', { targetType: 'storage', targetId: id, metadata: { endpoint, bucket: input.bucket } });
  return c.json({ id }, 201);
});

storageRoutes.post('/:id/check', async (c) => {
  const id = z.uuid().safeParse(c.req.param('id')).data ?? fail(404, 'not_found', 'Not found.');
  const user = me(c);
  const db = c.get('db');
  const [src] = await asUser(db, user.id, (tx) => tx.select().from(storageSources).where(and(eq(storageSources.id, id), isNotNull(storageSources.ownerId))).limit(1));
  if (!src) fail(404, 'not_found', 'That storage source is not connected.');
  let ok = true;
  let message = 'Write, read and delete all worked.';
  try {
    await testDriver(await driverFor(c.env, src));
  } catch (err) {
    if (!(err instanceof StorageError)) throw err;
    ok = false;
    message = err.message;
  }
  await asUser(db, user.id, (tx) => tx.update(storageSources).set({ status: ok ? 'ok' : 'failing', lastCheckAt: new Date() }).where(eq(storageSources.id, id)));
  return c.json({ ok, message });
});

storageRoutes.delete('/:id', async (c) => {
  const id = z.uuid().safeParse(c.req.param('id')).data ?? fail(404, 'not_found', 'Not found.');
  const user = me(c);
  const db = c.get('db');
  await asUser(db, user.id, async (tx) => {
    const [used] = await tx.select({ n: sql<number>`count(*)::int` }).from(books).where(eq(books.sourceId, id));
    if ((used?.n ?? 0) > 0) fail(409, 'source_in_use', 'Delete or move the books on this source first.');
    const gone = await tx.delete(storageSources).where(and(eq(storageSources.id, id), isNotNull(storageSources.ownerId))).returning({ id: storageSources.id });
    if (!gone.length) fail(404, 'not_found', 'That storage source is not connected.');
  });
  await audit(db, c.env, c.req.raw, { id: user.id, role: user.role }, 'storage.remove', { targetType: 'storage', targetId: id });
  return c.json({ ok: true });
});
