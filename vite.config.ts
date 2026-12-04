import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { handleImportImage } from './backend/importImage.mjs';

// /api is proxied to the small backend in backend/index.mjs, which holds the
// Clothsy API key. The browser never sees the key.
//
// /api/import-image (add clothes from a web link) needs no key, so the dev
// server answers it directly: `npm run dev` is enough for that feature.
export default defineConfig({
  // Relative asset paths, so the build works at any URL (e.g. GitHub Pages'
  // https://<user>.github.io/<repo>/). Routing is hash-based, so no 404 fallback is needed.
  base: './',
  plugins: [
    react(),
    {
      name: 'fitlocker-import-image',
      configureServer(server) {
        // Runs before Vite's own middlewares, including the /api proxy.
        server.middlewares.use('/api/import-image', (req, res) => {
          void handleImportImage(req, res);
        });
      },
    },
  ],
  server: {
    port: 5173,
    proxy: { '/api': 'http://localhost:8787' },
  },
});
