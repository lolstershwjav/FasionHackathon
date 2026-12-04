/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Set to "false" to call the real backend instead of simulating renders. */
  readonly VITE_TRYON_MOCK?: string;
  /** Backend origin for static builds (GitHub Pages). Empty = no backend, use fallbacks. */
  readonly VITE_API_BASE?: string;
}
