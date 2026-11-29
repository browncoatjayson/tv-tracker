// ---------------------------------------------------------------------------
// Domain types for the user's tracked data.
//
// Design notes:
//  - We store only *user data* (what you track, watch, and rate). Rich metadata
//    about shows/movies/episodes is fetched from TMDB and cached separately; it
//    is disposable and never part of a backup's "truth".
//  - `WatchEvent` is an append-only log. Never mutate past events — add new ones.
//    This makes multi-device merge (Phase 5: Google Drive sync) trivial.
// ---------------------------------------------------------------------------

/** A tracked title is a movie, a TV show, or a sports team (season of games). */
export type MediaType = 'movie' | 'show' | 'sport'

/** Where a title sits in your personal pipeline. */
export type WatchStatus = 'watchlist' | 'watching' | 'completed' | 'dropped'

/**
 * A show or movie the user is tracking.
 * `id` is a stable composite key `"<mediaType>:<tmdbId>"` so the same TMDB title
 * can never be added twice and merges across devices are unambiguous.
 */
export interface TrackedItem {
  id: string
  tmdbId: number
  /** IMDb id (e.g. "tt0903747") for outbound links. May be filled in later. */
  imdbId?: string
  mediaType: MediaType
  title: string
  /** TMDB poster path fragment (e.g. "/abc.jpg"); combine with an image base. */
  posterPath?: string
  /** Release year (movie) or first-air year (show). */
  year?: number
  status: WatchStatus
  /** Personal rating, 1–10. Undefined if unrated. */
  userRating?: number
  /** Pinned to the Favorites section at the top of the Library. */
  favorite?: boolean
  /** Most recent *aired* episode date (shows) or release date (movies), YYYY-MM-DD.
   *  Backfilled from TMDB; used for the "Last episode date" sort and the
   *  Released:aired filter. */
  lastAirDate?: string
  /** Next *upcoming* episode air date (shows) or future release date (movies),
   *  YYYY-MM-DD. Backfilled from TMDB; powers the Released:upcoming filter (a
   *  currently-airing show has both this and lastAirDate). Cleared once nothing
   *  is scheduled. */
  nextAirDate?: string
  /** Broad genres (e.g. ["Drama","Crime"]) — backfilled for filtering (also
   *  drives the Style filter: an "Animation" genre = animated, else live action). */
  genres?: string[]
  /** ISO 639-1 original-language code (e.g. "en") — backfilled for the language
   *  filter (English vs foreign). */
  language?: string
  /** Where to watch (networks + streaming names) — backfilled for filtering. */
  providers?: string[]
  /** Top-billed cast names — backfilled for the actor filter. */
  cast?: string[]
  /** Whether the show has ended/been cancelled (undefined for movies). */
  ended?: boolean
  /** Typical runtime in minutes (movie length, or a show's episode length). */
  runtime?: number
  /** Total episodes (shows only) — backfilled for the stats completion ratio. */
  episodeCount?: number
  /** TMDB's average score 0–10 — backfilled for the stats "critic profile". */
  tmdbRating?: number
  /** Movie franchise / collection name (e.g. "Halloween Collection") — backfilled
   *  for the Related section and the series: filter. Movies only. */
  series?: string
  /** Wikidata shared-universe / franchise name (e.g. "Child's Play"), spanning
   *  movies and shows. Backfilled from the detail page; broadens the series:
   *  filter across media. */
  universe?: string
  /** Alternate titles also matched by free-text Library search — currently a
   *  movie's edition labels (e.g. "Once Upon a Deadpool") so searching an edition
   *  name surfaces the base movie. Backfilled when editions are fetched. */
  aliases?: string[]
  /** Set when indexing couldn't fetch TMDB data for this title, so the stats
   *  "needs indexing" prompt stops flagging it. A full rebuild retries it. */
  indexFailed?: boolean
  /** Sports team metadata — present only when mediaType === 'sport'. Games are
   *  tracked as "episodes" (season = year, episode = game number), so the whole
   *  episode-tracking + sync machinery is reused. */
  sport?: {
    /** ESPN league key (e.g. "cfb"). */
    league: string
    /** ESPN team id (e.g. "158"). */
    teamId: string
    teamName: string
    /** Team logo URL (full URL, not a TMDB path). */
    logo?: string
  }
  /** When a movie was watched (editable; supports partial precision). */
  movieWatchedAt?: number
  /** Precision of movieWatchedAt for display. */
  movieWatchedPrecision?: 'day' | 'month' | 'year'
  /** A rewatch pass has been started on a fully-watched show, before any episode of
   *  the new pass is marked (the cold start). Once an episode is re-marked, the pass
   *  is derived from the episodes' watch counts and this flag self-clears. */
  rewatching?: boolean
  /** Free-text note the user added (shown under the title's description). */
  note?: string
  /** Epoch milliseconds. */
  addedAt: number
  updatedAt: number
}

/**
 * An append-only record that the user watched something at a point in time.
 * For movies, `episodeId` is null. For shows it identifies the episode.
 */
export interface WatchEvent {
  /** Auto-incrementing local id (Dexie `++id`). */
  id?: number
  /** Stable, synced identity (see {@link watchUid}). Lets an individual watch be
   *  re-dated or removed and still merge cleanly across devices. Absent only in
   *  pre-v10 rows until the upgrade back-fills it. */
  uid?: string
  /** FK to {@link TrackedItem.id}. */
  itemId: string
  /** `"<season>x<episode>"` for shows, or null for movies. */
  episodeId: string | null
  watchedAt: number
  /** Precision of {@link watchedAt} for display/edit (default `'day'`). */
  precision?: 'day' | 'month' | 'year'
  /** Per-watch memo (e.g. who you watched with, the theatre) — shown in the watch
   *  list and, for the latest watch, as a line on the Timeline. */
  memo?: string
  /** True if this was a rewatch (the episode/movie was already marked watched). */
  isRewatch: boolean
  /** Last time this watch's date was edited — for last-write-wins merge. */
  updatedAt?: number
}

/** Delete marker for a single watch, so removing one watch (not the whole title)
 *  propagates on sync instead of being resurrected from another device's copy. */
export interface EventTombstone {
  /** The removed {@link WatchEvent.uid}. */
  uid: string
  deletedAt: number
}

/**
 * Cached episode metadata (name + air date) for a tracked show. This is a
 * disposable cache fetched from TMDB — it powers episode-name search in the
 * Library and the Upcoming calendar. Never part of a backup.
 */
export interface CachedEpisode {
  /** `"<itemId>:<season>:<episode>"`. */
  id: string
  itemId: string
  season: number
  episode: number
  name: string
  /** YYYY-MM-DD, or null if unknown. */
  airDate: string | null
  /** Precise ISO UTC air time, preferred from Trakt (more reliable than TVmaze
   *  for streaming shows). Undefined when no precise time is known. */
  airstamp?: string
  /** Sport games only: ESPN's "game finished" flag. Lets callers tell a real
   *  upcoming game from one ESPN never marked complete even though its date
   *  passed (see `sportAirState`). Undefined for TV episodes. */
  completed?: boolean
}

/**
 * Current watched/unwatched state of a single episode, for quick UI toggles.
 * (The WatchEvent log is the history; this is the derived "latest" flag.)
 */
export interface EpisodeState {
  /** `"<itemId>:<season>:<episode>"`. */
  id: string
  itemId: string
  season: number
  episode: number
  watched: boolean
  /** How many times watched (0 = unwatched, 2 = watched twice). Enables rewatches. */
  watchCount?: number
  /** Deliberately skipped — won't be watched, so it drops out of the "to watch"
   *  feeds and reminders but isn't counted in watched stats. Mutually exclusive
   *  with `watched` (marking either clears the other). */
  skipped?: boolean
  watchedAt?: number
  /** Precision of watchedAt — 'day' (default) or a partial month/year the user
   *  entered via the Select-date dialog. Undefined is treated as 'day'. */
  watchedPrecision?: 'day' | 'month' | 'year'
  /** Personal rating of this episode, 1–10. Undefined if unrated. */
  userRating?: number
  /** Free-text note for this episode (shown under its description). */
  note?: string
  /** When this flag last changed (watch OR unwatch). Drives last-write-wins on sync. */
  updatedAt?: number
}

/**
 * A marker that a tracked item was deleted. Carried in backups so a sync removes
 * the title from Drive (and other devices) instead of resurrecting it. Kept until
 * a later re-add (with a newer `updatedAt`) supersedes it.
 */
export interface Tombstone {
  /** The deleted {@link TrackedItem.id}. */
  id: string
  deletedAt: number
}

/**
 * A "starred" actor (IMDb-style). Drives the Search "Starring Your Favorites"
 * section and the Stats "Favorite Actors" list. `removed` is a soft-delete so an
 * un-favorite propagates on sync (merge is last-write-wins by `updatedAt`).
 */
export interface FavoritePerson {
  /** TMDB person id. */
  id: number
  name: string
  /** TMDB profile photo path fragment (e.g. "/abc.jpg"). */
  profilePath?: string | null
  favoritedAt: number
  updatedAt: number
  /** Soft-delete flag (kept in the record so un-favoriting syncs). */
  removed?: boolean
}

/**
 * A streaming service the user subscribes to (drives the Search "Now Streaming"
 * section). `id` is the service key (e.g. "netflix"). `removed` is a soft-delete
 * so an un-favorite propagates on sync (merge is last-write-wins by updatedAt).
 */
export interface FavoriteService {
  /** Service key, e.g. "netflix" / "disney plus". */
  id: string
  label: string
  addedAt: number
  updatedAt: number
  removed?: boolean
}

/**
 * One title inside a {@link CustomList} — a lightweight snapshot so the list
 * renders without re-fetching every title. `id` is the title's route key
 * (`"show:1396"` | `"movie:603"` | `"sport:cfb-158"`), which also opens its
 * detail page. The title can be anything, whether or not it's in the library.
 */
export interface ListItem {
  id: string
  mediaType: MediaType
  title: string
  /** TMDB poster path (shows/movies, combine with an image base) or a full logo
   *  URL (sports). `mediaType` tells callers which. */
  poster?: string
  addedAt: number
}

/** User profile customization: an avatar (overrides the Google photo app-wide)
 *  and a Stats backdrop, with a timestamp for last-write-wins sync. Also carries
 *  the "Watch Next" favorite flag — a one-bit shortcut that rides the same synced
 *  file as the avatar rather than needing its own. */
export interface ProfileData {
  avatar?: string
  backdrop?: string
  /** Custom display name shown on the Stats page, overriding the Google name. */
  name?: string
  /** Whether the "Watch Next" shuffle shortcut is pinned to Library Favorites. */
  watchNext?: boolean
  updatedAt: number
}

/**
 * A user-created list of titles (movies, shows, teams) — TV Time-style Lists.
 * Lists live in their OWN store, deliberately kept out of the core backup: an
 * uploaded banner (stored as a resized base64 data URL) would bloat routine
 * syncs, so lists are synced as their own file (that part is wired up later).
 * Merge/sync is last-write-wins by `updatedAt`.
 */
export interface CustomList {
  id: string
  name: string
  description?: string
  /** Uploaded backdrop/banner as a resized base64 data URL (the hero background). */
  banner?: string
  /** Uploaded 2:3 poster as a resized base64 data URL. Shown on the list page and
   *  reused as the Stats card; falls back to a collage of member posters when unset. */
  poster?: string
  /** Pinned to the Library's Favorites section as a shortcut to the list. */
  favorite?: boolean
  items: ListItem[]
  createdAt: number
  updatedAt: number
}

// --- Cached title metadata (editions + music) --------------------------------
// Extra info fetched from slow/limited sources (Wikidata, MusicBrainz, …) and
// cached locally so a title isn't re-queried on every view. Derived sections each
// carry their own `fetchedAt` (including an empty result, so "nothing found"
// isn't re-fetched); the user's per-edition "seen" set carries its own timestamp.
// Synced inside the extras payload with a field-aware merge.

/** One alternate edition/cut of a movie (a named version like "Super Duper Cut",
 *  "Redux", or a theatrical re-release). The base/theatrical edition is NOT stored
 *  here — it's represented by the movie's own watched state. */
export interface MovieEdition {
  /** Stable id: the edition's Wikidata Q-id, or `tmdb:<id>`, or `manual:<n>`. */
  id: string
  label: string
  kind?: 'extended' | 'directors_cut' | 'rerelease' | 'alt' | 'other'
  year?: number
  runtimeMin?: number
  /** The edition's own TMDB movie id, if it has a separate TMDB entry (for dedup
   *  against the library and linking). */
  tmdbId?: number
  wikidataId?: string
  source: 'wikidata' | 'tmdb' | 'manual'
}

/** One song featured in a movie/episode. Links are built as search URLs rather
 *  than via a music API (see the music lookup design). */
export interface MusicTrack {
  title: string
  artist?: string
  /** Scene/placement note, when the source provides it (Tunefind/WhatSong). */
  scene?: string
  source: 'musicbrainz' | 'tunefind' | 'whatsong'
}

/**
 * Cached extra metadata for one title or episode, keyed by `movie:<tmdbId>` /
 * `show:<tmdbId>` / `episode:<itemId>:<season>:<episode>`. Every section is
 * optional and independently fetched + timestamped.
 */
export interface TitleMeta {
  id: string
  /** Alternate editions of a movie (empty array = looked up, none found). */
  editions?: MovieEdition[]
  editionsFetchedAt?: number
  /** Ids of alternate editions the user has marked seen (theatrical = movie
   *  watched, tracked separately on the item). */
  editionsSeen?: string[]
  seenUpdatedAt?: number
  /** Songs featured (empty array = looked up, none found). */
  music?: MusicTrack[]
  musicFetchedAt?: number
}

/** A gamification badge the user has earned. Append-only — a badge is never
 *  un-earned (deleting titles can't take it back), so merges keep the earliest
 *  earnedAt and there are no tombstones. */
export interface EarnedBadge {
  /** Matches a {@link BadgeDef} id in data/badges.ts. */
  id: string
  earnedAt: number
}
