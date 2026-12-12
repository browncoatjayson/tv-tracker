import { useSyncExternalStore } from 'react'
import {
  castNames,
  genreNames,
  getMovieDetails,
  isEndedStatus,
  runtimeOf,
  watchNames,
} from '../api/tmdb'
import { getEspnRaceSchedule, getEspnTeamSchedule, leagueByKey } from '../api/espn'
import { db } from './db'
import { cacheSeasonsBatched, cacheTraktAirstamps, getTvDetailsCached } from './episodeCache'
import { setItemMeta, setStatus } from './library'
import { cacheSportGames, parseSportId } from './sports'
import { queryClient } from './queryClient'
import { todayLocal } from '../utils/watchedDate'
import type { TrackedItem } from './types'

const HOUR = 1000 * 60 * 60
const today = () => todayLocal()

// ---------------------------------------------------------------------------
// Background episode indexer. Walks every tracked show and caches its episode
// names/dates so Library search covers full back-catalogs. Runs as a module-level
// singleton (survives route changes), is gentle on the API, and resumes: shows
// already fully cached are skipped, and completion is remembered across sessions.
// ---------------------------------------------------------------------------

const DONE_KEY = 'tvtracker.indexedShows'

function loadDone(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(DONE_KEY) || '[]') as string[])
  } catch {
    return new Set()
  }
}
function saveDone(s: Set<string>): void {
  try {
    localStorage.setItem(DONE_KEY, JSON.stringify([...s]))
  } catch {
    // ignore
  }
}

export interface IndexState {
  status: 'idle' | 'running' | 'done'
  done: number
  total: number
}

/** Whether a title is missing the backfilled stats fields (tmdbRating, and for
 *  shows episodeCount). Used to decide what the indexer should (re)process. */
function missesStatsFields(i: TrackedItem): boolean {
  // Sports have no TMDB data to backfill.
  if (i.mediaType === 'sport') return false
  if (i.tmdbRating === undefined) return true
  return i.mediaType === 'show' ? i.episodeCount == null : false
}

/**
 * Whether a title should still prompt a (re)index for complete stats. Excludes
 * dropped titles (the normal indexer skips them, so they'd nag forever) and ones
 * already flagged as unfetchable — a manual rebuild retries both.
 */
export function itemNeedsIndex(i: TrackedItem): boolean {
  if (i.status === 'dropped' || i.indexFailed) return false
  return missesStatsFields(i)
}

let state: IndexState = { status: 'idle', done: 0, total: 0 }
const subscribers = new Set<() => void>()

function setState(next: IndexState): void {
  state = next
  subscribers.forEach((fn) => fn())
}

function subscribe(cb: () => void): () => void {
  subscribers.add(cb)
  return () => subscribers.delete(cb)
}

export function useIndexProgress(): IndexState {
  return useSyncExternalStore(subscribe, () => state, () => state)
}

/**
 * Refresh a tracked team's / series' current-season games from ESPN into the
 * episode cache (and warm the shared schedule query the detail page reads), so the
 * Library and Upcoming feeds stay current without opening each team's page. Uses
 * the same query key + fetchers as SportDetail, so it also fixes stale rows written
 * by an older app version (the games are re-cached through the current logic).
 * Best-effort: a failed fetch just skips this pass and retries next launch.
 */
async function indexSport(item: TrackedItem): Promise<void> {
  const parsed = parseSportId(item.id)
  const lg = leagueByKey(parsed?.league)
  if (!parsed || !lg) return
  const season = new Date().getFullYear()
  const isRace = lg.kind === 'races'
  try {
    const schedule = await queryClient.fetchQuery({
      queryKey: ['espn-schedule', parsed.league, parsed.teamId, season],
      queryFn: () =>
        isRace
          ? getEspnRaceSchedule(parsed.league, season)
          : getEspnTeamSchedule(parsed.league, parsed.teamId, season),
      staleTime: HOUR,
    })
    if (schedule.games.length) await cacheSportGames(item.id, season, schedule.games)
  } catch {
    // ESPN unavailable — keep the existing cache; the next pass retries.
  }
}

/** Index one title: backfill genres/providers, and cache episodes (shows) or
 *  games (sports). */
async function indexItem(item: TrackedItem): Promise<void> {
  // Sports carry no TMDB metadata — refresh their games from ESPN instead.
  if (item.mediaType === 'sport') {
    await indexSport(item)
    return
  }
  if (item.mediaType === 'movie') {
    // Fetch through the shared query cache (same key the detail/Upcoming views
    // use) so indexing also warms them — not just the Dexie episode cache.
    const details = await queryClient.fetchQuery({
      queryKey: ['movie', item.tmdbId],
      queryFn: () => getMovieDetails(item.tmdbId),
      staleTime: HOUR,
    })
    // Released movies get their release date for the Library "last episode" sort;
    // unreleased ones are left blank so they sort to the end.
    const release = details.release_date
    await setItemMeta(item.id, {
      genres: genreNames(details),
      language: details.original_language,
      providers: watchNames(details),
      cast: castNames(details),
      runtime: runtimeOf(details),
      tmdbRating: details.vote_average,
      lastAirDate: release && release <= today() ? release : undefined,
      nextAirDate: release && release > today() ? release : undefined,
      series: details.belongs_to_collection?.name,
    })
    return
  }
  const details = await queryClient.fetchQuery({
    queryKey: ['tv', item.tmdbId],
    queryFn: () => getTvDetailsCached(item.id, item.tmdbId),
    staleTime: HOUR,
  })
  let runtime = runtimeOf(details)
  const ended = isEndedStatus(details.status)
  await setItemMeta(item.id, {
    genres: genreNames(details),
    language: details.original_language,
    providers: watchNames(details),
    cast: castNames(details),
    ended,
    runtime,
    episodeCount: details.number_of_episodes,
    tmdbRating: details.vote_average,
    // Last *aired* episode date — drives the "last episode" sort + Released:aired.
    lastAirDate: details.last_episode_to_air?.air_date ?? undefined,
    // Next *upcoming* episode — powers Released:upcoming for shows mid-run.
    nextAirDate: details.next_episode_to_air?.air_date ?? undefined,
  })
  // Reconcile the show's tracked status with reality on a full index:
  //  • A returning series must never sit in Completed — it belongs in Watching,
  //    and falls to "In Hiatus" on its own once nothing new is scheduled. This
  //    also covers a show that was finished but has since been renewed.
  //  • An ended show with every episode watched is genuinely done → Completed.
  // "Dropped" is a deliberate choice, so it's left untouched.
  if (item.status !== 'dropped') {
    if (!ended) {
      if (item.status === 'completed') await setStatus(item.id, 'watching')
    } else {
      const total = details.number_of_episodes ?? 0
      const watchedCount = await db.episodeStates
        .where('itemId')
        .equals(item.id)
        .filter((s) => s.watched)
        .count()
      if (total > 0 && watchedCount >= total && item.status !== 'completed') {
        await setStatus(item.id, 'completed')
      }
    }
  }
  // Dropped shows (only reached on a full rebuild) get their stats metadata but
  // skip the per-season episode caching — episode search isn't needed for them.
  if (item.status === 'dropped') return
  // Tally what's already cached in ONE read, then fetch every stale season in a
  // single batched TMDB request (append_to_response) — instead of a per-season
  // count + a per-season request.
  const wanted = details.seasons.filter((s) => s.episode_count > 0)
  const cached = await db.episodeCache.where('itemId').equals(item.id).toArray()
  const haveBySeason = new Map<number, number>()
  for (const r of cached) haveBySeason.set(r.season, (haveBySeason.get(r.season) ?? 0) + 1)
  // Re-fetch when the cached count doesn't MATCH TMDB's — not just when it's short.
  // An over-count means a phantom episode (one TMDB later removed) is cached; the
  // re-fetch prunes it (see pruneSeasonOrphans in episodeCache).
  const stale = wanted.filter((s) => (haveBySeason.get(s.season_number) ?? 0) !== s.episode_count)
  if (stale.length) {
    const bySeason = await cacheSeasonsBatched(
      item.id,
      item.tmdbId,
      stale.map((s) => s.season_number),
    )
    // Shows often lack episode_run_time; fall back to a real episode's runtime —
    // but only from a regular season (specials can be minisodes/recaps).
    if (runtime === undefined) {
      for (const s of stale) {
        if (s.season_number <= 0) continue
        const r = bySeason.get(s.season_number)?.find((e) => e.runtime && e.runtime > 0)?.runtime
        if (r) {
          runtime = r
          await setItemMeta(item.id, { runtime })
          break
        }
      }
    }
  }
  // Precise Trakt air times onto the cached rows (preferred over TVmaze for
  // streaming shows). One request per show; best-effort, no-op without Trakt.
  await cacheTraktAirstamps(item.id, item.tmdbId)
}

let running = false
let cancelled = false

/**
 * Request that an in-progress index stop. The workers check between items, so any
 * in-flight fetch finishes but no new titles start. Resumable: titles not yet
 * completed aren't marked done, so a later startIndexing() picks them up. Also
 * used before an account reset so a running index can't keep writing rows into
 * tables that are being cleared. No-op when nothing is running.
 */
export function cancelIndexing(): void {
  if (running) cancelled = true
}

/**
 * Start (or resume) indexing. Safe to call repeatedly; no-ops while running.
 * `full` is a manual rebuild: it also includes dropped titles and retries ones
 * that previously failed to fetch (otherwise both are left alone so they don't
 * nag or waste API calls on every background run).
 */
export async function startIndexing(
  opts: { full?: boolean; concurrency?: number } = {},
): Promise<void> {
  const { full = false, concurrency = 3 } = opts
  if (running) return
  running = true
  cancelled = false
  try {
    const done = loadDone()
    const allItems = await db.trackedItems.toArray()
    const all = full ? allItems : allItems.filter((i) => i.status !== 'dropped')
    // A manual full rebuild redoes every title (so fields added in a newer app
    // version — like lastAirDate — get backfilled, and the shared TMDB cache is
    // re-warmed). A background pass only touches titles not yet done or missing
    // stats, and skips known failures so they don't retry every time.
    const todo = all.filter((i) => {
      if (full) return true
      if (i.indexFailed) return false
      return !done.has(i.id) || missesStatsFields(i)
    })

    if (todo.length === 0) {
      setState({ status: 'done', done: all.length, total: all.length })
      return
    }

    let doneCount = all.length - todo.length
    setState({ status: 'running', done: doneCount, total: all.length })

    let cursor = 0
    const worker = async () => {
      while (cursor < todo.length) {
        if (cancelled) break
        const item = todo[cursor++]
        try {
          await indexItem(item)
          // Sports aren't marked "done": their schedules/scores change, so they
          // refresh on every pass (and re-cache through current logic), while
          // shows/movies are cached once and then skipped.
          if (item.mediaType !== 'sport') {
            done.add(item.id)
            saveDone(done)
          }
          // Clear a stale failure flag now that it succeeded.
          if (item.indexFailed) {
            try {
              await db.trackedItems.update(item.id, { indexFailed: false })
            } catch {
              // ignore
            }
          }
        } catch {
          // TMDB couldn't fetch it — flag so it stops prompting (a full rebuild
          // clears this and tries again). Left out of `done`.
          try {
            await db.trackedItems.update(item.id, { indexFailed: true })
          } catch {
            // ignore
          }
        }
        doneCount += 1
        setState({ status: 'running', done: doneCount, total: all.length })
      }
    }

    await Promise.all(Array.from({ length: Math.min(concurrency, todo.length) }, worker))
    // A cancelled run returns to idle and is resumable (unfinished titles weren't
    // marked done); only a full pass reports "done".
    if (cancelled) {
      setState({ status: 'idle', done: doneCount, total: all.length })
    } else {
      setState({ status: 'done', done: all.length, total: all.length })
    }
  } finally {
    running = false
  }
}
