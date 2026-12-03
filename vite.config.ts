import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// /api is proxied to the small backend in server/index.mjs, which holds the
// Clothsy API key. The browser never sees the key.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: { '/api': 'http://localhost:8787' },
  },
});
