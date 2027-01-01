import { connect } from '@digibook/db';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { apiPrefix, createAuth } from './auth';
import type { Env, Surface } from './env';
import { fail, type AppEnv, type SessionInfo } from './http';
import { maybeDaily } from './jobs';
import { adminRoutes } from './routes/admin';
import { billingRoutes } from './routes/billing';
import { collectionRoutes, noteRoutes } from './routes/library';
import { lookupRoutes } from './routes/lookup';
import { catalogueRoutes } from './routes/catalogues';
import { connectionRoutes } from './routes/connections';
import { koreaderRoutes } from './routes/koreader';
import { aiRoutes, translateRoutes } from './routes/help';
import { timeRoutes } from './routes/time';
import { claimRoutes, editionRoutes } from './routes/editions';
import { clubRoutes } from './routes/clubs';
import { familyRoutes } from './routes/family';
import { wordRoutes } from './routes/words';
import { ttsRoutes } from './routes/tts';
import { bookRoutes } from './routes/books';
import { storageRoutes } from './routes/storage';
import { meRoutes } from './routes/me';
import { meNikoRoutes, nikoRoutes } from './routes/niko';
import { publicRoutes } from './routes/public';

const SURFACES: readonly Surface[] = ['app', 'admin', 'landing'];

const app = new Hono<AppEnv>();

app.use('*', async (c, next) => {
  // Set only by the front Workers (packages/edge forwardToApi); the API has no public address.
  const surface = c.req.header('X-Digibook-Surface') as Surface | undefined;
  if (!surface || !SURFACES.includes(surface)) return c.json({ error: 'not_found' }, 404);
  // Each site reaches the API under its own prefix only: /admin/api for the admin portal, /api for the others.
  if (!c.req.path.startsWith(`${apiPrefix(surface)}/`)) return c.json({ error: 'not_found' }, 404);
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
    // No cron trigger: the daily checks ride on traffic and run after the response is sent.
    c.executionCtx.waitUntil(maybeDaily(c.env));
  }
});

/** Routes shared by every site, mounted at /api and /admin/api. The prefix check above keeps each site on its own. */
const api = new Hono<AppEnv>();

api.on(['GET', 'POST'], '/auth/*', (c) => {
  const auth = c.get('auth');
  return auth ? auth.handler(c.req.raw) : c.json({ error: 'not_found' }, 404);
});

/** Loads the signed-in person for routes that need one. A session from the other site never counts. */
api.use('/me/*', loadSession);
api.use('/me', loadSession);
api.use('/admin/*', loadSession);
for (const p of ['/books', '/books/*', '/storage', '/storage/*', '/notes', '/notes/*', '/collections', '/collections/*', '/tts', '/tts/*', '/lookup', '/reading-time', '/connections', '/connections/*', '/catalogues', '/catalogues/*', '/translate', '/ai', '/words', '/words/*', '/family', '/family/*', '/clubs', '/clubs/*', '/published', '/published/*', '/claims', '/claims/*']) api.use(p, loadSession);
// Billing needs a session, except Stripe's webhook, which proves itself with its signature instead.
for (const p of ['/billing', '/billing/checkout', '/billing/portal']) api.use(p, loadSession);

async function loadSession(c: import('hono').Context<AppEnv>, next: () => Promise<void>) {
  const auth = c.get('auth');
  if (!auth) fail(404, 'not_found', 'Not found.');
  const res = (await auth.api.getSession({ headers: c.req.raw.headers })) as SessionInfo | null;
  if (!res || res.session.surface !== c.get('surface') || res.user.banned) fail(401, 'signed_out', 'Please sign in.');
  c.set('me', res);
  await next();
}

api.route('/', publicRoutes);
api.route('/me/niko', meNikoRoutes);
api.route('/me', meRoutes);
api.route('/niko', nikoRoutes);
api.route('/admin', adminRoutes);
api.route('/books', bookRoutes);
api.route('/storage', storageRoutes);
api.route('/notes', noteRoutes);
api.route('/collections', collectionRoutes);
api.route('/billing', billingRoutes);
api.route('/tts', ttsRoutes);
api.route('/lookup', lookupRoutes);
api.route('/reading-time', timeRoutes);
api.route('/words', wordRoutes);
api.route('/family', familyRoutes);
api.route('/clubs', clubRoutes);
api.route('/published', editionRoutes);
api.route('/claims', claimRoutes);
api.route('/translate', translateRoutes);
api.route('/ai', aiRoutes);
api.route('/connections', connectionRoutes);
api.route('/catalogues', catalogueRoutes);
api.route('/koreader', koreaderRoutes); // Its own name and password, not a session.

app.route('/api', api);
app.route('/admin/api', api);

app.notFound((c) => c.json({ error: 'not_found', message: 'Not found.' }, 404));
app.onError((err, c) => {
  if (err instanceof HTTPException) return err.getResponse();
  console.error(JSON.stringify({ msg: 'unhandled', path: c.req.path, error: String(err) }));
  return c.json({ error: 'server_error', message: 'Something went wrong on our side. Try again in a moment.' }, 500);
});

export default { fetch: app.fetch } satisfies ExportedHandler<Env>;
