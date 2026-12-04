/**
 * Where the backend (backend/index.mjs) lives, and the session token it gave us.
 *
 * - `npm run dev` / `npm start`: same origin, /api is proxied by Vite.
 * - Static hosting (GitHub Pages): there is no backend unless VITE_API_BASE
 *   points at one (e.g. https://fitlocker-api.onrender.com). Without it the app
 *   skips the network calls and uses its built-in fallbacks.
 */
export const API_BASE = (import.meta.env.VITE_API_BASE ?? '').replace(/\/+$/, '');
export const HAS_API = import.meta.env.DEV || !!API_BASE;
export const apiUrl = (path: string) => API_BASE + path;

// Anonymous session: the backend hands out a random token on first visit; we keep it on this device.
const TOKEN_KEY = 'fitlocker-session';
export function getToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}
export function setToken(token: string | null) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* private mode: session lasts until reload */
  }
}

/** fetch() against the backend, with the session token attached when we have one. */
export function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  const token = getToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  return fetch(apiUrl(path), { ...init, headers });
}
