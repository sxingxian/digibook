import react from '@vitejs/plugin-react';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';

/** The parts of music-metadata: they read the tags of an audiobook being added. */
const tagReader = (c: { type: string; moduleIds?: string[] }) => c.type === 'chunk' && Boolean(c.moduleIds?.length) && c.moduleIds!.every((m) => /node_modules\/(music-metadata|strtok3|token-types|@tokenizer|@borewit|file-type|uint8array-extras|content-type|media-typer|debug|ms|ieee754|win-guid|link|inflate)\//.test(m));

/** Writes sw.js with the list of built app files, so the app opens offline after one visit. */
function serviceWorker(): Plugin {
  return {
    name: 'digibook-sw',
    apply: 'build',
    generateBundle(_, bundle) {
      const files = Object.keys(bundle)
        .filter((f) => f.startsWith('assets/') && !f.endsWith('.map'))
        // Only needed while adding a book, which needs the network anyway.
        .filter((f) => !/^assets\/(unpack|libarchive|mammoth|marked)/.test(f) && !tagReader(bundle[f]!))
        .map((f) => `/${f}`)
        .sort();
      const version = createHash('sha256').update(files.join('\n')).digest('hex').slice(0, 12);
      const source = readFileSync(new URL('./sw/sw.js', import.meta.url), 'utf8').replace('__VERSION__', version).replace('__ASSETS__', JSON.stringify(files));
      this.emitFile({ type: 'asset', fileName: 'sw.js', source });
    },
  };
}

export default defineConfig({
  plugins: [react(), serviceWorker()],
  build: { assetsInlineLimit: 0, sourcemap: false },
  // Local development: run the API with `pnpm --filter @digibook/api dev` and it is proxied here as the app surface.
  server: { proxy: { '/api': { target: 'http://localhost:8787', headers: { 'X-Digibook-Surface': 'app' } } } },
});
