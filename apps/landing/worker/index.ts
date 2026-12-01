/**
 * Worker in front of the landing page (digibook.midnightpoetry.studio): security headers and CSP in code, /admin sent
 * to the admin portal's own host, and /api/plans answered by the API Worker for the pricing section.
 */
import { cacheControl, COMMON_HEADERS, forwardToApi, landingCsp, withHeaders } from '@digibook/edge';

interface Env {
  ASSETS: Fetcher;
  API: Fetcher;
  ADMIN_URL: string;
}

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;
    if (path === '/admin' || path.startsWith('/admin/')) return Response.redirect(env.ADMIN_URL, 301);
    if (path === '/api/plans' && request.method === 'GET') return forwardToApi(request, env.API, 'landing');
    if (path.startsWith('/api/')) return withHeaders(new Response('Not found', { status: 404 }), COMMON_HEADERS);
    const res = await env.ASSETS.fetch(request);
    return withHeaders(res, { ...COMMON_HEADERS, 'Content-Security-Policy': landingCsp(), 'Cache-Control': cacheControl(path) });
  },
} satisfies ExportedHandler<Env>;
