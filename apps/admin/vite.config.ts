import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  // Served at digibook.midnightpoetry.studio/admin, so every URL in the build starts with /admin/.
  base: '/admin/',
  plugins: [react()],
  build: { assetsInlineLimit: 0, sourcemap: false },
  // Local development only: the admin Worker normally sets these after checking Cloudflare Access.
  server: {
    proxy: {
      '/admin/api': {
        target: 'http://localhost:8787',
        headers: { 'X-Digibook-Surface': 'admin', 'X-Digibook-Access-Email': process.env.DEV_ACCESS_EMAIL ?? '' },
      },
    },
  },
});
