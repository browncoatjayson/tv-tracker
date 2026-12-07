// ---------------------------------------------------------------------------
// "Year Rewind" — a Spotify-Wrapped-style recap of a viewing year.
//
// Availability: the VCR entry point shows from Dec 15 through Jan 15. The recap
// it opens always covers the year *ending* on that Dec 15 — i.e. the previous
// Dec 16 through the current Dec 15. So "2026 Rewind" runs 2025-12-16 →
// 2026-12-15 and is reachable 2026-12-15 → 2027-01-15; next year the title and
// range roll forward by one, nothing else changes.
//
// All of this is derived from the dated WatchEvent log, so it needs no new
// storage. Counts include rewatches (each viewing is its own event). Watch time
// mirrors the Stats hero: TV + Movies only (sports contribute no runtime).
// ---------------------------------------------------------------------------

import type { TrackedItem, WatchEvent } from './types'

export interface RewindWindow {
  /** The Rewind year — the year of the Dec 15 end date (e.g. 2026). */
  year: number
  /** Inclusive start: Dec 16 of (year − 1), local midnight, in ms. */
  startMs: number
  /** Inclusive end: Dec 15 of `year`, local end-of-day, in ms. */
  endMs: number
}

/**
 * The Rewind available right now, or null outside the Dec 15 → Jan 15 window.
 * Dec 15–31 → that year's Rewind; Jan 1–15 → the previous year's.
 */
export function currentRewind(now: Date = new Date()): RewindWindow | null {
  const y = now.getFullYear()
  const month = now.getMonth() // 0 = Jan … 11 = Dec
  const day = now.getDate()

  let year: number
  if (month === 11 && day >= 15) {
    year = y // Dec 15–31 → "{y} Rewind"
  } else if (month === 0 && day <= 15) {
    year = y - 1 // Jan 1–15 → still last year's Rewind
  } else {
    return null
  }
  return rewindWindow(year)
}

/** The window for a specific Rewind year (previous Dec 16 → this Dec 15). */
export function rewindWindow(year: number): RewindWindow {
  const start = new Date(year - 1, 11, 16, 0, 0, 0, 0) // Dec 16, prev year
  const end = new Date(year, 11, 15, 23, 59, 59, 999) // Dec 15, this year
  return { year, startMs: start.getTime(), endMs: end.getTime() }
}

export interface RewindStats {
  /** Movie viewings in the window (rewatches count). */
  movies: number
  /** TV episode viewings in the window. */
  episodes: number
  /** Sports games watched in the window. */
  games: number
  tvMinutes: number
  movieMinutes: number
  /** TV + Movies — matches the Stats "Total time watched" hero. */
  totalMinutes: number
}

/** Tally every watch event that falls inside the window. */
export function computeRewind(
  win: RewindWindow,
  items: TrackedItem[],
  events: WatchEvent[],
): RewindStats {
  const byId = new Map(items.map((i) => [i.id, i]))
  let movies = 0
  let episodes = 0
  let games = 0
  let tvMinutes = 0
  let movieMinutes = 0

  for (const e of events) {
    if (e.watchedAt < win.startMs || e.watchedAt > win.endMs) continue
    const it = byId.get(e.itemId)
    if (!it) continue
    const runtime = it.runtime ?? 0
    if (e.episodeId === null) {
      // Movie viewing.
      if (it.mediaType === 'movie') {
        movies += 1
        movieMinutes += runtime
      }
    } else if (it.mediaType === 'sport') {
      // A game (sport "episode") — counted, but no runtime in the time totals.
      games += 1
    } else if (it.mediaType === 'show') {
      episodes += 1
      tvMinutes += runtime
    }
  }

  return { movies, episodes, games, tvMinutes, movieMinutes, totalMinutes: tvMinutes + movieMinutes }
}

/** "4 days, 6 hours, 23 minutes" from a minute total (drops zero leading units,
 *  always keeps at least the minutes). */
export function formatDuration(totalMinutes: number): string {
  const m = Math.max(0, Math.round(totalMinutes))
  const days = Math.floor(m / 1440)
  const hours = Math.floor((m % 1440) / 60)
  const mins = m % 60
  const parts: string[] = []
  if (days) parts.push(`${days} ${days === 1 ? 'day' : 'days'}`)
  if (hours) parts.push(`${hours} ${hours === 1 ? 'hour' : 'hours'}`)
  if (mins || parts.length === 0) parts.push(`${mins} ${mins === 1 ? 'minute' : 'minutes'}`)
  return parts.join(', ')
}

/** The ready-to-paste social post for the Share button. */
export function rewindShareText(year: number, totalMinutes: number): string {
  return (
    `I tracked ${formatDuration(totalMinutes)} in TV Tracker in ${year}! ` +
    `Join me at https://tvtracker.alteriorfantasy.com/about.html and get everything ` +
    `you watched, tracked in one place. #tvtracker #rewind${year}`
  )
}
