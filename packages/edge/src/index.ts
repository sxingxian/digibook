/**
 * Response headers for digibook's web front ends, applied in code by the Worker in front of each site.
 * Every policy is first-party only: no CDNs, no third-party fonts, no trackers.
 */

/** Sent on every response from every digibook host. */
export const COMMON_HEADERS: Record<string, string> = {
  'Strict-Transport-Security': 'max-age=63072000; includeSubDomains; preload',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'X-Frame-Options': 'DENY',
};

const TURNSTILE = 'https://challenges.cloudflare.com';
/** Superior Niko, the one page that may show the reader app in a frame. */
const NIKO = 'https://app.midnightpoetry.studio';
const BASE = [
  "default-src 'self'",
  "base-uri 'none'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "form-action 'self'",
  "manifest-src 'self'",
  "worker-src 'self'",
  "font-src 'self'",
  'upgrade-insecure-requests',
];

/** Landing page: static, first-party scripts only (GSAP and Lenis are bundled, not loaded from a CDN). */
export function landingCsp(): string {
  return [...BASE, "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data:", "connect-src 'self'", "frame-src 'none'"].join('; ');
}

/**
 * Reader app and admin portal. Turnstile is allowed only where sign-up or sign-in uses it.
 * `reader` adds what the book reader needs: book pages, their styles, fonts and images are decrypted on the device and
 * shown from blob: URLs in frames. Scripts are still 'self' only, and that policy also covers the book frames, so
 * nothing inside a book can run. Superior Niko opens the reader app inside itself, as a browser would, so there it may be
 * framed by that address alone. (X-Frame-Options can't name one: browsers that know frame-ancestors go by that, and older
 * ones show nothing.) The admin portal may not be framed at all.
 */
export function appCsp(opts: { turnstile: boolean; reader?: boolean }): string {
  const t = opts.turnstile ? ` ${TURNSTILE}` : '';
  const blob = opts.reader ? ' blob:' : '';
  const frames = [opts.turnstile ? TURNSTILE : '', opts.reader ? 'blob:' : ''].filter(Boolean).join(' ');
  return [
    ...BASE.map((d) => {
      if (opts.reader && d === "font-src 'self'") return "font-src 'self' blob: data:";
      return opts.reader && d === "frame-ancestors 'none'" ? `frame-ancestors ${NIKO}` : d;
    }),
    // 'wasm-unsafe-eval' lets the PDF reader compile its own image decoders (JPEG 2000, JBIG2: scans and photos) from
    // our origin. It allows WebAssembly only: eval() and inline scripts stay blocked.
    `script-src 'self'${opts.reader ? " 'wasm-unsafe-eval'" : ''}${t}`,
    // React sets style attributes for progress bars and covers; no inline <script> is ever allowed.
    `style-src 'self' 'unsafe-inline'${blob}`,
    "img-src 'self' data: blob:",
    `media-src 'self'${blob}`,
    "connect-src 'self'",
    `frame-src ${frames || "'none'"}`,
  ].join('; ');
}

/**
 * /niko-link: the page that links this app to Superior Niko, which shows it in a frame. Only that address may frame it,
 * and it can do less than the app. The two Cross-Origin headers let an isolated page show it too.
 */
export const NIKO_LINK = '/niko-link';
export function nikoLinkHeaders(): Record<string, string> {
  const { 'X-Frame-Options': _, ...rest } = COMMON_HEADERS;
  return {
    ...rest,
    'Content-Security-Policy': [
      "default-src 'none'",
      "script-src 'self'",
      "style-src 'self'",
      "connect-src 'self'",
      'frame-ancestors https://app.midnightpoetry.studio',
      "base-uri 'none'",
      "form-action 'none'",
      'upgrade-insecure-requests',
    ].join('; '),
    'Cross-Origin-Embedder-Policy': 'require-corp',
    'Cross-Origin-Resource-Policy': 'same-site',
    'Cache-Control': 'no-cache',
  };
}

/** Copies a response with extra headers (responses from fetch() have immutable headers). */
export function withHeaders(res: Response, headers: Record<string, string>): Response {
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(headers)) out.headers.set(k, v);
  return out;
}

export function isHtml(res: Response): boolean {
  return (res.headers.get('Content-Type') ?? '').includes('text/html');
}

/** Long cache for hashed build files, no cache for everything else. */
export function cacheControl(path: string): string {
  return path.startsWith('/assets/') || path.startsWith('/_astro/') || path.startsWith('/fonts/')
    ? 'public, max-age=31536000, immutable'
    : 'no-cache';
}

/**
 * Hands /api/* to the API Worker through a service binding. The API has no public address, so this is its only door.
 * The surface header is set here and any copy sent by the browser is dropped, so the API can trust it.
 */
export async function forwardToApi(request: Request, api: Fetcher, surface: 'app' | 'admin' | 'landing', extra: Record<string, string> = {}): Promise<Response> {
  const headers = new Headers(request.headers);
  for (const h of [...headers.keys()]) if (h.toLowerCase().startsWith('x-digibook-')) headers.delete(h);
  headers.set('X-Digibook-Surface', surface);
  for (const [k, v] of Object.entries(extra)) headers.set(k, v);
  const res = await api.fetch(new Request(request, { headers }));
  return withHeaders(res, { ...COMMON_HEADERS, 'Cache-Control': res.headers.get('Cache-Control') ?? 'no-store', 'X-Robots-Tag': 'noindex' });
}

export * from './access';
