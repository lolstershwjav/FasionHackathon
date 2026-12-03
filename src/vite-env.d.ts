/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Set to "false" to call the real backend instead of simulating renders. */
  readonly VITE_TRYON_MOCK?: string;
}
