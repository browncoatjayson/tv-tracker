/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />
/// <reference types="vite-plugin-pwa/react" />

// Strongly-typed environment variables.
// Add new VITE_* vars here so TypeScript knows about them.
interface ImportMetaEnv {
  /** TMDB v4 Read Access Token (Bearer). Set in .env (git-ignored). */
  readonly VITE_TMDB_TOKEN?: string
  /** Google OAuth client ID for Drive sync. Public by design. */
  readonly VITE_GOOGLE_CLIENT_ID?: string
  /** Trakt API client ID. Needed to read reviews/comments. */
  readonly VITE_TRAKT_CLIENT_ID?: string
  /** Trakt API client secret. Needed for sign-in (posting/liking/replying). */
  readonly VITE_TRAKT_CLIENT_SECRET?: string
  /** TMDB proxy worker URL. When set, TMDB calls go through it (token stays server-side). */
  readonly VITE_TMDB_PROXY?: string
  /** Trakt proxy worker URL. When set, public Trakt reads go through it (no preflight, edge-cached). */
  readonly VITE_TRAKT_PROXY?: string
  /** Min ms between TMDB proxy requests — client pacing floor. Default 60. */
  readonly VITE_TMDB_MIN_INTERVAL_MS?: string
  /** Min ms between Trakt requests — flat client pacing (no adaptation). Default 400. */
  readonly VITE_TRAKT_MIN_INTERVAL_MS?: string
  /** Anonymous usage-stats worker URL. When set, the app sends a once-per-day,
   *  PII-free "active install" ping (see worker-stats/). Unset = no ping. */
  readonly VITE_STATS_API?: string
  /** Feedback worker URL (see worker-feedback/). When set, Report-a-problem and
   *  feature-request submissions POST here (which files a GitHub issue). Unset =
   *  the forms fall back to opening a pre-filled email. */
  readonly VITE_SUPPORT_ENDPOINT?: string
  /** Support email for the "Contact support" link and the mailto fallback.
   *  Defaults to the project's support address when unset. */
  readonly VITE_SUPPORT_EMAIL?: string
}

/** Build timestamp (ISO), injected by Vite `define`. Included in feedback reports
 *  so a bug can be tied to which build the reporter is running. */
declare const __APP_BUILD__: string

interface ImportMeta {
  readonly env: ImportMetaEnv
}
