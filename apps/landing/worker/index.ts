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

export default {
  async fetch(request, env): Promise<Response> {
    const path = new URL(request.url).pathname;
    // Cloudflare Access guards /admin before this Worker runs; the admin Worker checks Access's token again.
    if (path === '/admin' || path.startsWith('/admin/')) return env.ADMIN.fetch(request);
    if (path === '/api/plans' && request.method === 'GET') return forwardToApi(request, env.API, 'landing');
    if (path.startsWith('/api/')) return withHeaders(new Response('Not found', { status: 404 }), COMMON_HEADERS);
    const res = await env.ASSETS.fetch(request);
    return withHeaders(res, { ...COMMON_HEADERS, 'Content-Security-Policy': landingCsp(), 'Cache-Control': cacheControl(path) });
  },
} satisfies ExportedHandler<Env>;
