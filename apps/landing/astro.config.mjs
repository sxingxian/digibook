import { defineConfig } from 'astro/config';

// Static output served by the digibook-landing Worker. Scripts and styles are emitted as files (never inlined) so the
// Content-Security-Policy can stay script-src 'self'.
export default defineConfig({
  site: 'https://digibook.midnightpoetry.studio',
  output: 'static',
  build: { inlineStylesheets: 'never', format: 'directory' },
  vite: {
    build: { assetsInlineLimit: 0 },
    // Local development: the pricing section reads /api/plans from the API Worker (pnpm --filter @digibook/api dev).
    server: { proxy: { '/api': { target: 'http://localhost:8787', headers: { 'X-Digibook-Surface': 'landing' } } } },
  },
});
