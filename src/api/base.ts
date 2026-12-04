/**
 * Where the backend (server/index.mjs) lives.
 *
 * - `npm run dev`: same origin, /api is proxied by Vite.
 * - Static hosting (GitHub Pages): there is no backend unless VITE_API_BASE
 *   points at one (e.g. https://fitlocker-api.example.com). Without it the app
 *   skips the network calls and uses its built-in fallbacks.
 */
export const API_BASE = (import.meta.env.VITE_API_BASE ?? '').replace(/\/+$/, '');
export const HAS_API = import.meta.env.DEV || !!API_BASE;
export const apiUrl = (path: string) => API_BASE + path;
