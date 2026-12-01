import { connect } from '@digibook/db';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { createAuth } from './auth';
import type { Surface } from './env';
import { fail, type AppEnv, type SessionInfo } from './http';
import { adminRoutes } from './routes/admin';
import { meRoutes } from './routes/me';
import { publicRoutes } from './routes/public';

const SURFACES: readonly Surface[] = ['app', 'admin', 'landing'];

const app = new Hono<AppEnv>();

app.use('*', async (c, next) => {
  // Set only by the front Workers (packages/edge forwardToApi); the API has no public address.
  const surface = c.req.header('X-Digibook-Surface') as Surface | undefined;
  if (!surface || !SURFACES.includes(surface)) return c.json({ error: 'not_found' }, 404);
  const { db, end } = connect(c.env.HYPERDRIVE.connectionString);
  const accessEmail = surface === 'admin' ? (c.req.header('X-Digibook-Access-Email')?.toLowerCase() ?? null) : null;
  c.set('surface', surface);
  c.set('db', db);
  c.set('accessEmail', accessEmail);
  c.set('auth', surface === 'landing' ? null : createAuth(c.env, db, surface, accessEmail));
  c.set('me', null);
  try {
    await next();
  } finally {
    c.executionCtx.waitUntil(end());
  }
});

app.on(['GET', 'POST'], '/api/auth/*', (c) => {
  const auth = c.get('auth');
  return auth ? auth.handler(c.req.raw) : c.json({ error: 'not_found' }, 404);
});

/** Loads the signed-in person for routes that need one. A session from the other site never counts. */
app.use('/api/me/*', loadSession);
app.use('/api/me', loadSession);
app.use('/api/admin/*', loadSession);

async function loadSession(c: import('hono').Context<AppEnv>, next: () => Promise<void>) {
  const auth = c.get('auth');
  if (!auth) fail(404, 'not_found', 'Not found.');
  const res = (await auth.api.getSession({ headers: c.req.raw.headers })) as SessionInfo | null;
  if (!res || res.session.surface !== c.get('surface') || res.user.banned) fail(401, 'signed_out', 'Please sign in.');
  c.set('me', res);
  await next();
}

app.route('/api', publicRoutes);
app.route('/api/me', meRoutes);
app.route('/api/admin', adminRoutes);

app.notFound((c) => c.json({ error: 'not_found', message: 'Not found.' }, 404));
app.onError((err, c) => {
  if (err instanceof HTTPException) return err.getResponse();
  console.error(JSON.stringify({ msg: 'unhandled', path: c.req.path, error: String(err) }));
  return c.json({ error: 'server_error', message: 'Something went wrong on our side. Try again in a moment.' }, 500);
});

export default app;
