import { hasAired } from '../api/tmdb'
import { db } from '../data/db'
import { getSeasonEpisodesCached, getTvDetailsCached } from '../data/episodeCache'
import { markEpisode, setEpisodeSkipped, setEpisodeWatchCount, skipEpisodes } from '../data/library'
import type { CachedEpisode, EpisodeState } from '../data/types'
import { appConfirm } from './confirm'

/** Parse the TMDB id out of an item id like "show:1396". */
function tmdbIdOf(itemId: string): number {
  return Number(itemId.split(':')[1])
}

/**
 * Walk a show's seasons 1..`season` and collect every *aired* episode strictly
 * before (season, episode) that `needsCatchUp` flags. Best-effort: a details or
 * episode-cache fetch failure throws, so callers treat that as "no catch-up".
 * Shared by the watched and rewatch catch-up flows below.
 */
async function earlierAiredNeeding(
  itemId: string,
  season: number,
  episode: number,
  stateOf: (season: number, episode: number) => EpisodeState | undefined,
  needsCatchUp: (s: EpisodeState | undefined) => boolean,
): Promise<{ season: number; episode: number }[]> {
  const tmdbId = tmdbIdOf(itemId)
  if (!Number.isFinite(tmdbId)) return []

  const previous: { season: number; episode: number }[] = []

  // The authoritative season list + per-season episode counts (so we can tell
  // when the local cache is missing episodes and needs a refetch).
  const details = await getTvDetailsCached(itemId, tmdbId)
  const cached = await db.episodeCache.where('itemId').equals(itemId).toArray()
  const cachedBySeason = new Map<number, CachedEpisode[]>()
  for (const e of cached) {
    const arr = cachedBySeason.get(e.season) ?? []
    arr.push(e)
    cachedBySeason.set(e.season, arr)
  }

  const seasons = (details.seasons ?? [])
    .filter((s) => s.season_number >= 1 && s.season_number <= season)
    .sort((a, b) => a.season_number - b.season_number)

  for (const s of seasons) {
    let eps = (cachedBySeason.get(s.season_number) ?? []).map((e) => ({
      season: e.season,
      episode: e.episode,
      airDate: e.airDate,
    }))
    // Refetch (and recache) a season whose local copy looks incomplete.
    if (eps.length < s.episode_count) {
      const fetched = await getSeasonEpisodesCached(itemId, tmdbId, s.season_number)
      eps = fetched.map((e) => ({
        season: e.season_number,
        episode: e.episode_number,
        airDate: e.air_date,
      }))
    }
    for (const e of eps) {
      const before = e.season < season || (e.season === season && e.episode < episode)
      if (!before || !hasAired(e.airDate)) continue
      if (!needsCatchUp(stateOf(e.season, e.episode))) continue
      previous.push({ season: e.season, episode: e.episode })
    }
  }
  return previous
}

/**
 * Mark an episode watched, then — if earlier *aired* episodes (in any season) are
 * still unwatched — offer to mark all of them too. Shared by the Show, Episode
 * and Upcoming views so "I just watched S2E5" can catch up everything before it.
 *
 * Resolves after the catch-up (or immediately when there's nothing earlier). The
 * season walk is best-effort: a details/episode fetch failure just skips the
 * offer, leaving the one episode marked. Specials (season 0) have no linear
 * predecessors, so they never prompt.
 */
export async function markWatchedWithCatchUp(
  itemId: string,
  season: number,
  episode: number,
): Promise<void> {
  await markEpisode(itemId, season, episode, true)
  if (season < 1) return

  let previous: { season: number; episode: number }[] = []
  try {
    const states = await db.episodeStates.where('itemId').equals(itemId).toArray()
    const byKey = new Map(states.map((s) => [`${s.season}:${s.episode}`, s]))
    previous = await earlierAiredNeeding(
      itemId,
      season,
      episode,
      (s, e) => byKey.get(`${s}:${e}`),
      // Watched or skipped episodes are both "handled" — neither needs catching up.
      (s) => !((s?.watchCount ?? (s?.watched ? 1 : 0)) > 0 || s?.skipped),
    )
  } catch {
    return // best-effort; the single episode stays marked
  }

  if (previous.length === 0) return
  const ok = await appConfirm(
    `Mark ${previous.length} earlier ${previous.length === 1 ? 'episode' : 'episodes'} as watched too?`,
  )
  if (!ok) return
  for (const p of previous) {
    await markEpisode(itemId, p.season, p.episode, true)
  }
}

/**
 * Re-watch an episode into the current rewatch pass (bumping its watch count to
 * `baseline + 1`), then — if earlier episodes aren't yet re-watched this pass —
 * offer to bump all of them too. The rewatch analogue of
 * {@link markWatchedWithCatchUp}: `baseline` is the show's completed-pass count,
 * so "needs catch-up" means an aired, non-skipped episode still sitting at the
 * baseline (not yet seen this pass). Best-effort season walk; a fetch failure
 * leaves just the one episode bumped.
 */
export async function rewatchWithCatchUp(
  itemId: string,
  season: number,
  episode: number,
  baseline: number,
): Promise<void> {
  await setEpisodeWatchCount(itemId, season, episode, baseline + 1)
  if (season < 1) return

  let previous: { season: number; episode: number }[] = []
  try {
    const states = await db.episodeStates.where('itemId').equals(itemId).toArray()
    const byKey = new Map(states.map((s) => [`${s.season}:${s.episode}`, s]))
    previous = await earlierAiredNeeding(
      itemId,
      season,
      episode,
      (s, e) => byKey.get(`${s}:${e}`),
      // Already re-watched this pass (count past the baseline) or skipped = handled.
      (s) => !((s?.watchCount ?? (s?.watched ? 1 : 0)) > baseline || s?.skipped),
    )
  } catch {
    return
  }

  if (previous.length === 0) return
  const ok = await appConfirm(
    `Mark ${previous.length} earlier ${previous.length === 1 ? 'episode' : 'episodes'} as rewatched too?`,
  )
  if (!ok) return
  for (const p of previous) {
    await setEpisodeWatchCount(itemId, p.season, p.episode, baseline + 1)
  }
}

/**
 * Mark an episode skipped, then — if earlier episodes *in the same season* are
 * still unwatched and unskipped — offer to skip those too. Unlike watched
 * catch-up, this stays within the one season (you might still watch earlier
 * seasons). Best-effort: a fetch failure just leaves the one episode skipped.
 */
export async function skipWithCatchUp(
  itemId: string,
  season: number,
  episode: number,
): Promise<void> {
  await setEpisodeSkipped(itemId, season, episode, true)
  if (season < 1) return // specials have no linear predecessors

  const tmdbId = tmdbIdOf(itemId)
  if (!Number.isFinite(tmdbId)) return

  const earlier: { season: number; episode: number }[] = []
  try {
    const states = await db.episodeStates.where('itemId').equals(itemId).toArray()
    const handled = new Set(
      states.filter((s) => s.watched || s.skipped).map((s) => `${s.season}:${s.episode}`),
    )
    const eps = await getSeasonEpisodesCached(itemId, tmdbId, season)
    for (const e of eps) {
      if (e.episode_number >= episode) continue // only earlier in this season
      if (handled.has(`${season}:${e.episode_number}`)) continue
      earlier.push({ season, episode: e.episode_number })
    }
  } catch {
    return
  }

  if (earlier.length === 0) return
  const ok = await appConfirm(
    `Skip ${earlier.length} earlier ${earlier.length === 1 ? 'episode' : 'episodes'} this season too?`,
  )
  if (!ok) return
  await skipEpisodes(itemId, earlier, true)
}
