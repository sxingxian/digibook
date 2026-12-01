import { users } from '@digibook/db';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { fail, type AppEnv } from '../http';

export const meRoutes = new Hono<AppEnv>();

// Read from the database, not the session cookie cache, so a theme or name saved on another device shows at once.
meRoutes.get('/', async (c) => {
  const [user] = await c
    .get('db')
    .select({ id: users.id, email: users.email, name: users.name, role: users.role, theme: users.theme })
    .from(users)
    .where(eq(users.id, c.get('me')!.user.id))
    .limit(1);
  if (!user) fail(401, 'signed_out', 'Please sign in.');
  return c.json({ user });
});

const patch = z.object({
  name: z.string().trim().max(120).optional(),
  theme: z.enum(['system', 'light', 'dark']).optional(),
}).strict();

meRoutes.patch('/', async (c) => {
  const body = patch.safeParse(await c.req.json().catch(() => null));
  if (!body.success) fail(400, 'invalid', 'Check the fields and try again.');
  await c.get('db').update(users).set(body.data).where(eq(users.id, c.get('me')!.user.id));
  return c.json({ ok: true });
});
