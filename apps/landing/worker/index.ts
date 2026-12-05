/**
 * Worker in front of digibook.midnightpoetry.studio: the landing page with its security headers and CSP, /api/plans
 * answered by the API Worker for the pricing section, and every /admin request handed to the admin portal's Worker.
 */
import { cacheControl, COMMON_HEADERS, forwardToApi, landingCsp, withHeaders } from '@digibook/edge';

interface Env {
  ASSETS: Fetcher;
  API: Fetcher;
  ADMIN: Fetcher;
}

/**
 * /api/plans is the same for everyone, so this data centre keeps a copy for as long as the API's Cache-Control says
 * (a minute). Visitors then don't each reach the database. Query strings are dropped so they can't bypass the copy.
 */
async function cachedPlans(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const cache = caches.default;
  const key = new Request(new URL('/api/plans', request.url).toString(), { method: 'GET' });
  const hit = await cache.match(key);
  if (hit) return hit;
  const res = await forwardToApi(key, env.API, 'landing');
  if (res.ok && !res.headers.has('Set-Cookie')) ctx.waitUntil(cache.put(key, res.clone()));
  return res;
}

export default {
  async fetch(request, env, ctx): Promise<Response> {
    const path = new URL(request.url).pathname;
    // Cloudflare Access guards /admin before this Worker runs; the admin Worker checks Access's token again.
    if (path === '/admin' || path.startsWith('/admin/')) return env.ADMIN.fetch(request);
    if (path === '/api/plans' && request.method === 'GET') return cachedPlans(request, env, ctx);
    if (path.startsWith('/api/')) return withHeaders(new Response('Not found', { status: 404 }), COMMON_HEADERS);
    const res = await env.ASSETS.fetch(request);
    return withHeaders(res, { ...COMMON_HEADERS, 'Content-Security-Policy': landingCsp(), 'Cache-Control': cacheControl(path) });
  },
} satisfies ExportedHandler<Env>;
