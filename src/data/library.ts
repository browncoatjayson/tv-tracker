import { db, episodeKey, itemKey } from './db'
import { scheduleAutoSync } from './autoSync'
import { hasAired } from '../api/tmdb'
import { watchUid } from './watchEventId'
import { markFlag } from './appFlags'
import { isHoliday } from '../utils/holidays'
import type { MediaType, TrackedItem, WatchEvent, WatchStatus } from './types'
import type { DatePrecision } from '../utils/watchedDate'

/**
 * Latch the "Tradition" badge when the user marks (or dates) a movie watched on a
 * holiday. Fired from the interactive movie-watch mutators at the moment of the
 * action — deliberately NOT a retroactive scan of the watch log, so importing or
 * signing in with past holiday viewings doesn't award it. Only a day-precision date
 * pins a specific calendar day, so month/year-precision watches never qualify.
 */
function noteTraditionWatch(watchedAt: number, precision: DatePrecision): void {
  if (precision !== 'day') return
  if (isHoliday(new Date(watchedAt))) markFlag('tradition')
}

/** Build a new watch-event row with a stable synced id + edit metadata. */
function newWatchEvent(
  itemId: string,
  episodeId: string | null,
  watchedAt: number,
  isRewatch: boolean,
  precision: DatePrecision = 'day',
): Omit<WatchEvent, 'id'> {
  return {
    uid: watchUid({ itemId, episodeId, watchedAt, isRewatch }),
    itemId,
    episodeId,
    watchedAt,
    precision,
    isRewatch,
    updatedAt: Date.now(),
  }
}

// ---------------------------------------------------------------------------
// The "repository": every write to user data goes through one of these helpers
// so that invariants (timestamps, the append-only watch log, composite keys)
// live in exactly one place. Views never touch `db` directly for writes.
// ---------------------------------------------------------------------------

/** Minimal info needed to start tracking a title (comes from a TMDB search result). */
export interface NewTrackedItem {
  tmdbId: number
  mediaType: MediaType
  title: string
  imdbId?: string
  posterPath?: string
  year?: number
  status?: WatchStatus
}

/** Add a title to the library (or return the existing one if already tracked). */
export async function addItem(input: NewTrackedItem): Promise<TrackedItem> {
  const id = itemKey(input.mediaType, input.tmdbId)
  const existing = await db.trackedItems.get(id)
  if (existing) return existing

  const now = Date.now()
  const item: TrackedItem = {
    id,
    tmdbId: input.tmdbId,
    imdbId: input.imdbId,
    mediaType: input.mediaType,
    title: input.title,
    posterPath: input.posterPath,
    year: input.year,
    status: input.status ?? 'watchlist',
    addedAt: now,
    updatedAt: now,
  }
  await db.transaction('rw', db.trackedItems, db.tombstones, async () => {
    await db.trackedItems.add(item)
    // Re-adding supersedes any prior deletion so sync won't fight over it.
    await db.tombstones.delete(id)
  })
  scheduleAutoSync()
  return item
}

/** Patch fields on a tracked item and bump `updatedAt`. */
export async function updateItem(
  id: string,
  changes: Partial<Omit<TrackedItem, 'id' | 'tmdbId' | 'mediaType' | 'addedAt'>>,
): Promise<void> {
  await db.trackedItems.update(id, { ...changes, updatedAt: Date.now() })
  scheduleAutoSync()
}

export async function setStatus(id: string, status: WatchStatus): Promise<void> {
  await updateItem(id, { status })
}

/** Backfill filterable metadata (genres, providers, cast) without bumping updatedAt. */
export async function setItemMeta(
  id: string,
  meta: {
    genres?: string[]
    /** ISO 639-1 original-language code (e.g. "en") — for the language filter. */
    language?: string
    providers?: string[]
    cast?: string[]
    ended?: boolean
    runtime?: number
    episodeCount?: number
    tmdbRating?: number
    /** Last aired episode date (shows) or release date (movies), YYYY-MM-DD. */
    lastAirDate?: string
    /** Next upcoming episode / future release date, YYYY-MM-DD (undefined clears). */
    nextAirDate?: string
    /** Movie franchise / collection name (for the series: filter). */
    series?: string
    /** Wikidata shared-universe name (cross-media series: matching). */
    universe?: string
    /** Alternate titles for free-text search (movie edition labels). */
    aliases?: string[]
  },
): Promise<void> {
  await db.trackedItems.update(id, meta)
}

/** Watch state for the seen: filter — completed = watched, dropped stays its own
 *  (always-excluded) state, everything else (watchlist / watching) = unwatched. */
export function seenState(status: WatchStatus): 'watched' | 'unwatched' | 'dropped' {
  return status === 'completed' ? 'watched' : status === 'dropped' ? 'dropped' : 'unwatched'
}

/** Toggle a title's Favorite flag. */
export async function toggleFavorite(id: string, favorite: boolean): Promise<void> {
  await updateItem(id, { favorite })
}

/**
 * Change the recorded watched date of an already-watched episode (the user can
 * correct the auto-filled date). No-op if the episode isn't marked watched.
 */
export async function setEpisodeWatchedDate(
  itemId: string,
  season: number,
  episode: number,
  watchedAt: number,
  precision: 'day' | 'month' | 'year' = 'day',
): Promise<void> {
  const id = episodeKey(itemId, season, episode)
  const now = Date.now()
  await db.transaction('rw', db.episodeStates, db.trackedItems, async () => {
    const prev = await db.episodeStates.get(id)
    if (!prev?.watched) return
    await db.episodeStates.update(id, { watchedAt, watchedPrecision: precision, updatedAt: now })
    await db.trackedItems.update(itemId, { updatedAt: now })
  })
}

/** Set (1–10) or clear (undefined) the user's personal rating. */
export async function setRating(id: string, rating: number | undefined): Promise<void> {
  await updateItem(id, { userRating: rating })
}

/**
 * Set (1–10) or clear (undefined) the user's rating for a single episode. Rating
 * an episode does not mark it watched; it just records the score. Creates the
 * episode-state row if needed and bumps the show's updatedAt for sync.
 */
export async function setEpisodeRating(
  itemId: string,
  season: number,
  episode: number,
  rating: number | undefined,
): Promise<void> {
  const id = episodeKey(itemId, season, episode)
  const now = Date.now()
  await db.transaction('rw', db.episodeStates, db.trackedItems, async () => {
    const prev = await db.episodeStates.get(id)
    await db.episodeStates.put({
      id,
      itemId,
      season,
      episode,
      watched: prev?.watched ?? false,
      watchCount: prev?.watchCount,
      watchedAt: prev?.watchedAt,
      userRating: rating,
      updatedAt: now,
    })
    await db.trackedItems.update(itemId, { updatedAt: now })
  })
}

/**
 * Remove a title and all of its watch history, and record a tombstone so the
 * deletion propagates on the next Google Drive sync (removing it from Drive and
 * other devices) instead of being resurrected from a stale copy.
 */
export async function removeItem(id: string): Promise<void> {
  await db.transaction(
    'rw',
    db.trackedItems,
    db.watchEvents,
    db.episodeStates,
    db.tombstones,
    async () => {
      await db.trackedItems.delete(id)
      await db.watchEvents.where('itemId').equals(id).delete()
      await db.episodeStates.where('itemId').equals(id).delete()
      await db.tombstones.put({ id, deletedAt: Date.now() })
    },
  )
  scheduleAutoSync()
}

/**
 * Set an episode's absolute watch count (0 = unwatched, 2 = watched twice). Logs
 * one watch event per increment (rewatch flagged for counts beyond the first),
 * which is what enables per-episode rewatch passes.
 */
export async function setEpisodeWatchCount(
  itemId: string,
  season: number,
  episode: number,
  count: number,
): Promise<void> {
  const id = episodeKey(itemId, season, episode)
  const episodeId = `${season}x${episode}`
  await db.transaction(
    'rw',
    db.episodeStates,
    db.watchEvents,
    db.eventTombstones,
    db.trackedItems,
    async () => {
      const prev = await db.episodeStates.get(id)
      const now = Date.now()
      const events = await episodeEvents(itemId, episodeId) // oldest → newest

      if (count <= 0) {
        // Unwatch: drop (and tombstone) the episode's watches, like clearing a movie.
        await tombstoneEvents(events, now)
        await db.episodeStates.put({
          id,
          itemId,
          season,
          episode,
          watched: false,
          watchCount: 0,
          watchedAt: undefined,
          watchedPrecision: undefined,
          userRating: prev?.userRating,
          skipped: prev?.skipped ?? false,
          updatedAt: now,
        })
      } else {
        // Add a watch event per new watch (2nd+ = rewatch), or drop the newest
        // extras when lowering the count — undoing a pass removes the most recent
        // watch, keeping the original. New events are spaced by 1ms so each gets a
        // distinct (timestamp-based) uid.
        if (events.length < count) {
          for (let k = events.length; k < count; k++) {
            await db.watchEvents.add(newWatchEvent(itemId, episodeId, now + (k - events.length), k >= 1))
          }
        } else if (events.length > count) {
          await tombstoneEvents(events.slice(count), now)
        }
        const after = await episodeEvents(itemId, episodeId)
        const latest = after[after.length - 1]
        await db.episodeStates.put({
          id,
          itemId,
          season,
          episode,
          watched: true,
          watchCount: count,
          watchedAt: latest?.watchedAt ?? now,
          watchedPrecision: latest?.precision ?? 'day',
          userRating: prev?.userRating,
          skipped: false,
          updatedAt: now,
        })
      }
      // Watching an episode moves a watchlist title into "watching" (never touches
      // completed/dropped — those are deliberate states).
      const item = await db.trackedItems.get(itemId)
      const promote = count > 0 && item?.status === 'watchlist' ? { status: 'watching' as const } : {}
      await db.trackedItems.update(itemId, { updatedAt: now, ...promote })

      // Rewatch bookkeeping: keep the `rewatching` flag authoritative for completed
      // shows — set it while any episode is ahead of the baseline (a pass is under
      // way), clear it once every watched episode is level again (the pass finished,
      // or was never really started). Because the flag then tells the whole story,
      // the Library can detect a rewatch from the item alone and never has to scan
      // every completed show's episodes. One cheap per-show read per mark.
      if (item?.status === 'completed') {
        const all = await db.episodeStates.where('itemId').equals(itemId).toArray()
        let min = Infinity
        let max = 0
        for (const s of all) {
          if (!s.watched) continue
          const c = s.watchCount ?? 1
          if (c < min) min = c
          if (c > max) max = c
        }
        if (min !== Infinity) {
          const inPass = max > min
          if (inPass && !item.rewatching) {
            await db.trackedItems.update(itemId, { rewatching: true, updatedAt: now })
          } else if (!inPass && item.rewatching) {
            await db.trackedItems.update(itemId, { rewatching: false, updatedAt: now })
          }
        }
      }
    },
  )
  scheduleAutoSync()
}

/**
 * Mark one or more episodes skipped (or clear the skip). Skipping clears any
 * watched state and count; the episode then drops out of the "to watch" feeds and
 * reminders without counting toward watched stats. Like watching, it moves a
 * watchlist title into "watching". One transaction + one auto-sync for the batch.
 */
export async function skipEpisodes(
  itemId: string,
  eps: { season: number; episode: number }[],
  skipped = true,
): Promise<void> {
  if (!eps.length) return
  const now = Date.now()
  await db.transaction(
    'rw',
    db.episodeStates,
    db.watchEvents,
    db.eventTombstones,
    db.trackedItems,
    async () => {
      for (const { season, episode } of eps) {
        const id = episodeKey(itemId, season, episode)
        const prev = await db.episodeStates.get(id)
        // Skipping (or un-skipping) leaves the episode unwatched, so drop its watches.
        await tombstoneEvents(await episodeEvents(itemId, `${season}x${episode}`), now)
        await db.episodeStates.put({
          id,
          itemId,
          season,
          episode,
          watched: false,
          watchCount: 0,
          watchedAt: undefined,
          watchedPrecision: undefined,
          userRating: prev?.userRating,
          skipped,
          updatedAt: now,
        })
      }
      const item = await db.trackedItems.get(itemId)
      const promote = skipped && item?.status === 'watchlist' ? { status: 'watching' as const } : {}
      await db.trackedItems.update(itemId, { updatedAt: now, ...promote })
    },
  )
  scheduleAutoSync()
}

/** Skip (or un-skip) a single episode. */
export async function setEpisodeSkipped(
  itemId: string,
  season: number,
  episode: number,
  skipped: boolean,
): Promise<void> {
  await skipEpisodes(itemId, [{ season, episode }], skipped)
}

/**
 * Simple watched toggle (first-pass). Marking watched keeps any existing higher
 * rewatch count; unmarking sets it to 0. (Marking watched also clears a skip.)
 */
export async function markEpisode(
  itemId: string,
  season: number,
  episode: number,
  watched: boolean,
): Promise<void> {
  const prev = await db.episodeStates.get(episodeKey(itemId, season, episode))
  const prevCount = prev?.watchCount ?? (prev?.watched ? 1 : 0)
  await setEpisodeWatchCount(itemId, season, episode, watched ? Math.max(1, prevCount) : 0)
}

/**
 * Set every watched episode of a show back to unwatched — undoes a bulk or
 * accidental "mark all watched" so you can re-mark where you actually are.
 * Skipped episodes and per-episode ratings are preserved, and the append-only
 * watch-history log is left intact (same as un-checking a single episode).
 * Returns how many episodes were cleared. One transaction + one sync.
 */
export async function clearWatchedEpisodes(itemId: string): Promise<number> {
  const states = await db.episodeStates.where('itemId').equals(itemId).toArray()
  const watched = states.filter((s) => (s.watchCount ?? (s.watched ? 1 : 0)) > 0)
  if (watched.length === 0) return 0
  const now = Date.now()
  await db.transaction(
    'rw',
    db.episodeStates,
    db.watchEvents,
    db.eventTombstones,
    db.trackedItems,
    async () => {
      for (const s of watched) {
        // Clearing a watch drops its events too (they're this episode's watch list).
        await tombstoneEvents(await episodeEvents(itemId, `${s.season}x${s.episode}`), now)
        await db.episodeStates.put({
          ...s,
          watched: false,
          watchCount: 0,
          watchedAt: undefined,
          watchedPrecision: undefined,
          updatedAt: now,
        })
      }
      await db.trackedItems.update(itemId, { updatedAt: now })
    },
  )
  scheduleAutoSync()
  return watched.length
}

/**
 * Mark every aired, not-yet-watched, non-skipped episode of a show watched — the
 * "catch me up" action (used when completing an ongoing series, which really just
 * means "I'm current"). Draws on the cached episode list, skips specials and
 * deliberately-skipped episodes, and leaves the show's status alone. Returns how
 * many episodes were newly marked. One transaction + one sync.
 */
export async function markAllAiredWatched(itemId: string): Promise<number> {
  const eps = await db.episodeCache.where('itemId').equals(itemId).toArray()
  const now = Date.now()
  let marked = 0
  await db.transaction('rw', db.episodeStates, db.watchEvents, db.trackedItems, async () => {
    for (const e of eps) {
      if (e.season === 0) continue // skip specials
      if (!hasAired(e.airDate)) continue
      const id = episodeKey(itemId, e.season, e.episode)
      const prev = await db.episodeStates.get(id)
      if (prev?.skipped) continue // respect a deliberate skip
      if ((prev?.watchCount ?? (prev?.watched ? 1 : 0)) > 0) continue // already watched
      await db.episodeStates.put({
        id,
        itemId,
        season: e.season,
        episode: e.episode,
        watched: true,
        watchCount: 1,
        watchedAt: now,
        userRating: prev?.userRating,
        updatedAt: now,
      })
      await db.watchEvents.add(newWatchEvent(itemId, `${e.season}x${e.episode}`, now, false))
      marked++
    }
    await db.trackedItems.update(itemId, { updatedAt: now })
  })
  if (marked) scheduleAutoSync()
  return marked
}

/** Log a (re)watch of a movie. */
export async function markMovieWatched(itemId: string, isRewatch = false): Promise<void> {
  const now = Date.now()
  await db.transaction('rw', db.watchEvents, db.trackedItems, async () => {
    await db.watchEvents.add(newWatchEvent(itemId, null, now, isRewatch))
    await db.trackedItems.update(itemId, {
      updatedAt: now,
      status: 'completed',
      movieWatchedAt: now,
      movieWatchedPrecision: 'day',
    })
  })
  noteTraditionWatch(now, 'day')
  scheduleAutoSync()
}

/** Remove an episode's watched mark — e.g. clearing a mistaken one from the
 *  "Watched on" date picker. Unwatches the episode, and if the show had been
 *  marked Completed it returns to Watching (it's no longer fully caught up). */
export async function clearEpisodeWatched(
  itemId: string,
  season: number,
  episode: number,
): Promise<void> {
  await setEpisodeWatchCount(itemId, season, episode, 0)
  const item = await db.trackedItems.get(itemId)
  if (item?.status === 'completed') await setStatus(itemId, 'watching')
}

/** Undo a movie's watched state — remove its watch events and return it to the
 *  watchlist. Used by the Theatrical edition checkbox when you un-mark "seen". */
export async function clearMovieWatched(itemId: string): Promise<void> {
  const now = Date.now()
  await db.transaction('rw', db.watchEvents, db.eventTombstones, db.trackedItems, async () => {
    const gone = await db.watchEvents
      .where('itemId')
      .equals(itemId)
      .and((e) => e.episodeId === null)
      .toArray()
    await db.watchEvents.bulkDelete(gone.map((e) => e.id!).filter((id) => id !== undefined))
    // Tombstone each removed watch so the deletion propagates on sync instead of
    // being resurrected from another device's copy of the (previously append-only) log.
    await db.eventTombstones.bulkPut(
      gone.filter((e) => e.uid).map((e) => ({ uid: e.uid as string, deletedAt: now })),
    )
    await db.trackedItems.update(itemId, {
      updatedAt: now,
      status: 'watchlist',
      movieWatchedAt: undefined,
      movieWatchedPrecision: undefined,
    })
  })
  scheduleAutoSync()
}

/** Start/stop a show's rewatch pass (the cold-start flag; see TrackedItem). */
export async function setRewatching(itemId: string, on: boolean): Promise<void> {
  await db.trackedItems.update(itemId, { rewatching: on, updatedAt: Date.now() })
  scheduleAutoSync()
}

const REWATCH_BACKFILL_KEY = 'tvtracker.rewatchFlags.v1'

/**
 * One-time reconcile of the `rewatching` flag with episode counts for every
 * completed show. The flag is now authoritative (so the Library can detect a
 * rewatch without scanning episodes), but data from before that — and any show
 * whose in-progress pass had its flag cleared by the old logic — needs the flag
 * set once. Runs at most once per device (localStorage guard); from then on the
 * data layer keeps the flag in step on each mark. Best-effort and deferred, so it
 * never competes with first paint.
 */
export async function backfillRewatchFlags(): Promise<void> {
  try {
    if (localStorage.getItem(REWATCH_BACKFILL_KEY) === '1') return
  } catch {
    return // no storage → can't track "done once"; skip rather than redo each launch
  }
  try {
    const shows = await db.trackedItems.where('status').equals('completed').toArray()
    const now = Date.now()
    let changed = 0
    for (const item of shows) {
      if (item.mediaType !== 'show') continue
      const states = await db.episodeStates.where('itemId').equals(item.id).toArray()
      let min = Infinity
      let max = 0
      for (const s of states) {
        if (!s.watched) continue
        const c = s.watchCount ?? 1
        if (c < min) min = c
        if (c > max) max = c
      }
      if (min === Infinity) continue
      const inPass = max > min
      if (inPass && !item.rewatching) {
        await db.trackedItems.update(item.id, { rewatching: true, updatedAt: now })
        changed++
      } else if (!inPass && item.rewatching) {
        await db.trackedItems.update(item.id, { rewatching: false, updatedAt: now })
        changed++
      }
    }
    localStorage.setItem(REWATCH_BACKFILL_KEY, '1')
    if (changed) scheduleAutoSync()
  } catch {
    // best-effort; retried next launch (the guard is only set on success)
  }
}

/**
 * End an in-progress rewatch: drop every episode re-watched this pass back to the
 * baseline (completed-pass) count — removing those rewatch events — and clear the
 * cold-start flag, so the show returns to Completed. The earlier passes are kept,
 * so the user can start a fresh rewatch later. Returns how many episodes reverted.
 */
export async function endRewatch(itemId: string, baseline: number): Promise<number> {
  const states = await db.episodeStates.where('itemId').equals(itemId).toArray()
  const ahead = states.filter((s) => (s.watchCount ?? (s.watched ? 1 : 0)) > baseline)
  // Lower each episode seen this pass back to the baseline (setEpisodeWatchCount
  // tombstones the newest events + auto-clears the flag once all are level again).
  for (const s of ahead) {
    await setEpisodeWatchCount(itemId, s.season, s.episode, baseline)
  }
  // Clear the cold-start flag too (covers a pass started but never marked).
  await db.trackedItems.update(itemId, { rewatching: false, updatedAt: Date.now() })
  scheduleAutoSync()
  return ahead.length
}

/** Set (or clear, with '') a title's free-text note. */
export async function setItemNote(itemId: string, note: string): Promise<void> {
  await db.trackedItems.update(itemId, { note: note || undefined, updatedAt: Date.now() })
  scheduleAutoSync()
}

/** Set (or clear, with '') an episode's note. Creates the episode-state row if the
 *  episode has no state yet (you can note an episode you haven't watched). */
export async function setEpisodeNote(
  itemId: string,
  season: number,
  episode: number,
  note: string,
): Promise<void> {
  const id = episodeKey(itemId, season, episode)
  const now = Date.now()
  await db.transaction('rw', db.episodeStates, db.trackedItems, async () => {
    const prev = await db.episodeStates.get(id)
    await db.episodeStates.put({
      ...(prev ?? { id, itemId, season, episode, watched: false }),
      note: note || undefined,
      updatedAt: now,
    })
    await db.trackedItems.update(itemId, { updatedAt: now })
  })
  scheduleAutoSync()
}

/** Set a movie's (editable) watched date, with day/month/year precision. */
export async function setMovieWatchedDate(
  itemId: string,
  watchedAt: number,
  precision: 'day' | 'month' | 'year',
): Promise<void> {
  await db.trackedItems.update(itemId, {
    movieWatchedAt: watchedAt,
    movieWatchedPrecision: precision,
    updatedAt: Date.now(),
  })
  noteTraditionWatch(watchedAt, precision)
}

/** The movie's watch events (one row per watch/rewatch), oldest → newest. */
async function movieEvents(itemId: string): Promise<WatchEvent[]> {
  const rows = await db.watchEvents
    .where('itemId')
    .equals(itemId)
    .and((e) => e.episodeId === null)
    .toArray()
  return rows.sort((a, b) => a.watchedAt - b.watchedAt)
}

/** Point the movie's denormalized "last on" date at its most recent remaining watch
 *  (or clear it, returning the movie to the watchlist, when none are left). */
async function resyncMovieHeadline(itemId: string, now: number): Promise<void> {
  const events = await movieEvents(itemId)
  if (events.length === 0) {
    await db.trackedItems.update(itemId, {
      updatedAt: now,
      status: 'watchlist',
      movieWatchedAt: undefined,
      movieWatchedPrecision: undefined,
    })
    return
  }
  const latest = events[events.length - 1]
  await db.trackedItems.update(itemId, {
    updatedAt: now,
    movieWatchedAt: latest.watchedAt,
    movieWatchedPrecision: latest.precision ?? 'day',
  })
}

/**
 * Edit one watch's date (by its stable {@link WatchEvent.uid}), with day/month/year
 * precision. The movie's "last on" date re-syncs to its newest remaining watch. The
 * uid is preserved so the edit merges across devices by last-write-wins.
 */
export async function setWatchDate(
  uid: string,
  watchedAt: number,
  precision: DatePrecision,
  memo?: string,
): Promise<void> {
  const now = Date.now()
  await db.transaction('rw', db.watchEvents, db.episodeStates, db.trackedItems, async () => {
    const ev = await db.watchEvents.where('uid').equals(uid).first()
    if (!ev?.id) return
    await db.watchEvents.update(ev.id, { watchedAt, precision, memo: memo || undefined, updatedAt: now })
    if (ev.episodeId === null) {
      await resyncMovieHeadline(ev.itemId, now)
      noteTraditionWatch(watchedAt, precision)
    } else await resyncEpisodeHeadline(ev.itemId, ev.episodeId, now)
  })
  scheduleAutoSync()
}

/** Remove a single watch (by uid) — e.g. a mistaken rewatch — leaving the others.
 *  Tombstoned so the removal propagates on sync; the "last on" date re-syncs. For an
 *  episode's last watch, the episode is unwatched (and a completed show reopens). */
export async function removeWatch(uid: string): Promise<void> {
  const now = Date.now()
  let reopenShow: string | null = null
  await db.transaction(
    'rw',
    db.watchEvents,
    db.eventTombstones,
    db.episodeStates,
    db.trackedItems,
    async () => {
      const ev = await db.watchEvents.where('uid').equals(uid).first()
      if (!ev?.id) return
      await db.watchEvents.delete(ev.id)
      await db.eventTombstones.put({ uid, deletedAt: now })
      if (ev.episodeId === null) {
        await resyncMovieHeadline(ev.itemId, now)
      } else {
        const { unwatched } = await resyncEpisodeHeadline(ev.itemId, ev.episodeId, now)
        await db.trackedItems.update(ev.itemId, { updatedAt: now })
        if (unwatched) {
          const item = await db.trackedItems.get(ev.itemId)
          if (item?.status === 'completed') reopenShow = ev.itemId
        }
      }
    },
  )
  if (reopenShow) await setStatus(reopenShow, 'watching')
  scheduleAutoSync()
}

/**
 * Reconcile a legacy movie whose editable "last on" date (movieWatchedAt) was set
 * before per-watch editing existed and so drifted from its single watch event. Only
 * touches a movie with exactly one watch (unambiguous); multi-watch legacy titles
 * are left to settle on first edit. A no-op once they agree, so it's safe to call
 * whenever the movie's watch card renders.
 */
export async function reconcileMovieWatches(itemId: string): Promise<void> {
  const now = Date.now()
  await db.transaction('rw', db.watchEvents, db.trackedItems, async () => {
    const item = await db.trackedItems.get(itemId)
    if (!item || item.movieWatchedAt == null) return
    const events = await movieEvents(itemId)
    if (events.length !== 1) return
    const ev = events[0]
    const p = item.movieWatchedPrecision ?? 'day'
    if (ev.id && (ev.watchedAt !== item.movieWatchedAt || (ev.precision ?? 'day') !== p)) {
      await db.watchEvents.update(ev.id, { watchedAt: item.movieWatchedAt, precision: p, updatedAt: now })
    }
  })
}

// --- Episode watches -------------------------------------------------------
// Episode watch events were an append-only log kept only for history (nothing read
// them but stats, which use episodeStates). To let an episode's watches be listed
// and edited like a movie's, the events for a given episode are reconciled to its
// `watchCount`, and the episode's "watched on" date mirrors its newest watch.

/** One episode's watch events (oldest → newest). */
async function episodeEvents(itemId: string, episodeId: string): Promise<WatchEvent[]> {
  const rows = await db.watchEvents
    .where('itemId')
    .equals(itemId)
    .and((e) => e.episodeId === episodeId)
    .toArray()
  return rows.sort((a, b) => a.watchedAt - b.watchedAt)
}

/** Delete the given watch events and tombstone them (so the removal syncs). */
async function tombstoneEvents(events: WatchEvent[], now: number): Promise<void> {
  const ids = events.map((e) => e.id).filter((id): id is number => id != null)
  if (ids.length) await db.watchEvents.bulkDelete(ids)
  const tombs = events.filter((e) => e.uid).map((e) => ({ uid: e.uid as string, deletedAt: now }))
  if (tombs.length) await db.eventTombstones.bulkPut(tombs)
}

/** Point an episode's state (watchCount + "watched on") at its current events —
 *  unwatching it when the last one is gone. Must run inside a rw transaction over
 *  episodeStates + watchEvents. Returns whether the episode ended up unwatched. */
async function resyncEpisodeHeadline(
  itemId: string,
  episodeId: string,
  now: number,
): Promise<{ unwatched: boolean }> {
  const [seasonStr, episodeStr] = episodeId.split('x')
  const season = Number(seasonStr)
  const episode = Number(episodeStr)
  const id = episodeKey(itemId, season, episode)
  const prev = await db.episodeStates.get(id)
  const events = await episodeEvents(itemId, episodeId)
  if (events.length === 0) {
    await db.episodeStates.put({
      id,
      itemId,
      season,
      episode,
      watched: false,
      watchCount: 0,
      watchedAt: undefined,
      watchedPrecision: undefined,
      userRating: prev?.userRating,
      skipped: prev?.skipped ?? false,
      updatedAt: now,
    })
    return { unwatched: true }
  }
  const latest = events[events.length - 1]
  await db.episodeStates.put({
    id,
    itemId,
    season,
    episode,
    watched: true,
    watchCount: events.length,
    watchedAt: latest.watchedAt,
    watchedPrecision: latest.precision ?? 'day',
    userRating: prev?.userRating,
    skipped: false,
    updatedAt: now,
  })
  return { unwatched: false }
}

/**
 * Reconcile one episode's watch events to its current `watchCount`, so the Select-
 * date dialog lists exactly the episode's watches (no stale rows left by an earlier
 * unwatch, no missing rows). Prunes extras (tombstoned), back-fills any shortfall at
 * the recorded date, and adopts a legacy edited "watched on" date onto a sole watch.
 * A no-op once they agree, so it's safe to call whenever the episode page renders.
 */
export async function reconcileEpisodeWatches(
  itemId: string,
  season: number,
  episode: number,
): Promise<void> {
  const episodeId = `${season}x${episode}`
  const id = episodeKey(itemId, season, episode)
  const now = Date.now()
  await db.transaction('rw', db.episodeStates, db.watchEvents, db.eventTombstones, async () => {
    const state = await db.episodeStates.get(id)
    if (!state?.watched) return
    const n = state.watchCount ?? 1
    const events = await episodeEvents(itemId, episodeId)
    if (events.length > n) {
      await tombstoneEvents(events.slice(0, events.length - n), now)
    } else if (events.length < n) {
      // Fabricate the missing watches at the recorded date (spaced by 1ms so each
      // gets a distinct uid; newest lands on the recorded date).
      const base = state.watchedAt ?? now
      const p = state.watchedPrecision ?? 'day'
      for (let k = events.length; k < n; k++) {
        await db.watchEvents.add(newWatchEvent(itemId, episodeId, base - (n - 1 - k), k > 0, p))
      }
    }
    // A single watch adopts the (possibly edited) recorded date, mirroring movies.
    const after = await episodeEvents(itemId, episodeId)
    if (after.length === 1 && state.watchedAt != null) {
      const ev = after[0]
      const p = state.watchedPrecision ?? 'day'
      if (ev.id && (ev.watchedAt !== state.watchedAt || (ev.precision ?? 'day') !== p)) {
        await db.watchEvents.update(ev.id, {
          watchedAt: state.watchedAt,
          precision: p,
          updatedAt: now,
        })
      }
    }
  })
}
