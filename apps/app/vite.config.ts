import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  build: { assetsInlineLimit: 0, sourcemap: false },
  // Local development: run the API with `pnpm --filter @digibook/api dev` and it is proxied here as the app surface.
  server: { proxy: { '/api': { target: 'http://localhost:8787', headers: { 'X-Digibook-Surface': 'app' } } } },
});
