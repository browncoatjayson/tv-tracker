import {
  getSeasonEpisodes,
  getSeasonsBatched,
  getTvDetails,
  type TmdbEpisode,
  type TmdbTvDetails,
} from '../api/tmdb'
import { getTraktEpisodeTimes } from '../api/trakt'
import { db, episodeKey } from './db'
import type { CachedEpisode } from './types'

/**
 * Fetch show details and opportunistically cache the next/last episode names, so
 * a freshly-added show's upcoming episode is searchable before a full index runs.
 */
/**
 * TMDB has no air *time*, so when re-caching episode rows from TMDB, keep any
 * precise airstamp already stored (from Trakt) rather than clobbering it with
 * undefined. Mutates the rows in place.
 */
async function preserveAirstamps(rows: CachedEpisode[]): Promise<void> {
  if (rows.length === 0) return
  const existing = await db.episodeCache.bulkGet(rows.map((r) => r.id))
  rows.forEach((r, i) => {
    const prev = existing[i]?.airstamp
    if (prev && r.airstamp == null) r.airstamp = prev
  })
}

/**
 * Drop cached rows for a season that TMDB no longer lists — a "phantom" episode
 * (e.g. a placeholder finale TMDB scheduled then removed when the season was
 * trimmed) would otherwise linger forever, since every cache writer only upserts.
 * The Library reads the cache directly, so a phantom shows up there as a bogus
 * next-unwatched episode even though the show page (fresh TMDB) has the right list.
 *
 * Only prunes against an authoritative, NON-EMPTY episode list, so a transient
 * empty/failed fetch can never wipe a real season. `keep` is the set of episode
 * numbers TMDB currently returns for `season`.
 */
async function pruneSeasonOrphans(
  itemId: string,
  season: number,
  keep: Set<number>,
): Promise<void> {
  if (keep.size === 0) return
  try {
    const rows = await db.episodeCache.where('itemId').equals(itemId).toArray()
    const stale = rows.filter((r) => r.season === season && !keep.has(r.episode))
    if (stale.length) await db.episodeCache.bulkDelete(stale.map((r) => r.id))
  } catch {
    // Best-effort; a phantom just lingers until the next successful re-cache.
  }
}

export async function getTvDetailsCached(itemId: string, tmdbId: number): Promise<TmdbTvDetails> {
  const details = await getTvDetails(tmdbId)
  const rows: CachedEpisode[] = []
  for (const ep of [details.next_episode_to_air, details.last_episode_to_air]) {
    if (ep?.name) {
      rows.push({
        id: episodeKey(itemId, ep.season_number, ep.episode_number),
        itemId,
        season: ep.season_number,
        episode: ep.episode_number,
        name: ep.name,
        airDate: ep.air_date,
      })
    }
  }
  if (rows.length) {
    try {
      await preserveAirstamps(rows)
      await db.episodeCache.bulkPut(rows)
    } catch {
      // best-effort
    }
  }
  return details
}

/**
 * Fetch a season's episodes from TMDB and store their names + air dates in the
 * local episode cache (used by Library episode search and the Upcoming calendar).
 * Returns the episodes so callers can use them directly as a query result.
 */
export async function getSeasonEpisodesCached(
  itemId: string,
  tmdbId: number,
  season: number,
): Promise<TmdbEpisode[]> {
  const episodes = await getSeasonEpisodes(tmdbId, season)
  const rows: CachedEpisode[] = episodes.map((e) => ({
    id: episodeKey(itemId, e.season_number, e.episode_number),
    itemId,
    season: e.season_number,
    episode: e.episode_number,
    name: e.name,
    airDate: e.air_date,
  }))
  try {
    await preserveAirstamps(rows)
    await db.episodeCache.bulkPut(rows)
    await pruneSeasonOrphans(itemId, season, new Set(episodes.map((e) => e.episode_number)))
  } catch {
    // Caching is best-effort; ignore storage failures.
  }
  return episodes
}

/**
 * Fetch several seasons at once (one TMDB request via append_to_response) and
 * store all their episodes in the local cache in a single bulk write. Returns
 * seasonNumber → episodes so the caller can read them (e.g. for a runtime
 * fallback). Best-effort on the write, like getSeasonEpisodesCached.
 */
export async function cacheSeasonsBatched(
  itemId: string,
  tmdbId: number,
  seasonNumbers: number[],
): Promise<Map<number, TmdbEpisode[]>> {
  const bySeason = await getSeasonsBatched(tmdbId, seasonNumbers)
  const rows: CachedEpisode[] = []
  for (const episodes of bySeason.values()) {
    for (const e of episodes) {
      rows.push({
        id: episodeKey(itemId, e.season_number, e.episode_number),
        itemId,
        season: e.season_number,
        episode: e.episode_number,
        name: e.name,
        airDate: e.air_date,
      })
    }
  }
  if (rows.length) {
    try {
      await preserveAirstamps(rows)
      await db.episodeCache.bulkPut(rows)
      for (const [season, episodes] of bySeason) {
        if (episodes.length) {
          await pruneSeasonOrphans(itemId, season, new Set(episodes.map((e) => e.episode_number)))
        }
      }
    } catch {
      // Caching is best-effort; ignore storage failures.
    }
  }
  return bySeason
}

/**
 * Fetch this show's precise air times from Trakt and store them on the already-
 * cached episode rows (preferred over TVmaze for streaming shows). One Trakt
 * request for the whole show. Best-effort and a no-op when Trakt isn't
 * configured or has no times — callers still have the TVmaze fallback.
 */
export async function cacheTraktAirstamps(itemId: string, tmdbId: number): Promise<void> {
  try {
    const times = await getTraktEpisodeTimes(tmdbId)
    if (times.size === 0) return
    const rows = await db.episodeCache.where('itemId').equals(itemId).toArray()
    const updated = rows
      .map((r) => ({ row: r, stamp: times.get(`${r.season}:${r.episode}`) }))
      .filter((x) => x.stamp && x.stamp !== x.row.airstamp)
      .map((x) => ({ ...x.row, airstamp: x.stamp }))
    if (updated.length) await db.episodeCache.bulkPut(updated)
  } catch {
    // Best-effort; the TVmaze airstamp remains the fallback.
  }
}

/** Upsert one episode's precise air time (used to fill the viewed episode on the
 *  Episode page, bundled with its Trakt comment lookup). Best-effort. */
export async function cacheEpisodeAirstamp(ep: CachedEpisode): Promise<void> {
  try {
    const existing = await db.episodeCache.get(ep.id)
    if (existing?.airstamp === ep.airstamp) return
    await db.episodeCache.put({ ...existing, ...ep })
  } catch {
    // ignore storage errors
  }
}
