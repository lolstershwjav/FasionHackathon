import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { handleImportImage } from './server/importImage.mjs';

// /api is proxied to the small backend in server/index.mjs, which holds the
// Clothsy API key. The browser never sees the key.
//
// /api/import-image (add clothes from a web link) needs no key, so the dev
// server answers it directly: `npm run dev` is enough for that feature.
export default defineConfig({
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
