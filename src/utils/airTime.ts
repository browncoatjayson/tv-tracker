import { hasAired } from '../api/tmdb'

// Time-of-day aware helpers built on the precise TVmaze airstamp (full datetime
// with timezone). Without an airstamp we fall back to the date-only comparison.

/** Whether an episode has aired. Prefers the exact air time, so an episode airing
 *  later today counts as not-yet-aired instead of already out. */
export function hasAiredByTime(airDate: string | null | undefined, airstamp?: string): boolean {
  return airstamp ? Date.now() >= Date.parse(airstamp) : hasAired(airDate ?? null)
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

/**
 * Whether an episode is out yet across EVERY known release signal: the TMDB air
 * date, an optional precise airstamp (TVmaze/Trakt time-of-day), and an optional
 * alternate plain date (e.g. TVmaze's earlier streaming date). Aired once the
 * EARLIEST of these has passed, so a "mark watched" control matches the earliest
 * date the card shows. When the precise airstamp is itself the earliest signal,
 * its time-of-day is honoured — an episode airing later today stays not-yet-aired
 * until its airstamp, not from local midnight.
 */
export function hasAiredByEarliest(
  airDate: string | null | undefined,
  airstamp: string | undefined,
  altDate: string | null | undefined,
): boolean {
  const earliest = earlierDate(airDate, altDate)
  if (airstamp) {
    const t = Date.parse(airstamp)
    if (!Number.isNaN(t)) {
      const s = new Date(t)
      const stampDay = `${s.getFullYear()}-${pad2(s.getMonth() + 1)}-${pad2(s.getDate())}`
      // Distrust a precise time that lands BEFORE the listed release date: a real
      // airstamp never precedes an episode's own release date, so one that does is
      // stale or mismatched data (e.g. a Trakt airstamp whose episode numbering
      // differs from TMDB's). Gate on the plain date instead, so the Library/show
      // page stay "upcoming" until the release date rather than flipping watchable
      // days early.
      if (earliest && stampDay < earliest) return hasAired(earliest)
      if (Date.now() >= t) return true
      // The precise moment is still ahead: only count as aired if a plain date
      // STRICTLY before the airstamp's local day has already passed (a different,
      // earlier source released it), so tonight's timed air still gates correctly.
      if (earliest && earliest < stampDay && hasAired(earliest)) return true
      return false
    }
  }
  return hasAired(earliest ?? null)
}

/** Whether the airstamp falls on the viewer's local calendar date (today). */
export function airsToday(airstamp: string | undefined): boolean {
  if (!airstamp) return false
  const d = new Date(airstamp)
  if (Number.isNaN(d.getTime())) return false
  const now = new Date()
  return (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  )
}

/** Compact local air time, e.g. "7:00p" / "11:30a". Undefined if unparseable. */
export function compactAirTime(airstamp: string | undefined): string | undefined {
  if (!airstamp) return undefined
  const d = new Date(airstamp)
  if (Number.isNaN(d.getTime())) return undefined
  let h = d.getHours()
  const suffix = h >= 12 ? 'p' : 'a'
  h = h % 12 || 12
  return `${h}:${String(d.getMinutes()).padStart(2, '0')}${suffix}`
}

/** Clock time in am/pm, dropping ":00": "8pm", "8:30pm", "11am". Undefined if
 *  unparseable. */
export function clockTime(airstamp: string | undefined): string | undefined {
  if (!airstamp) return undefined
  const d = new Date(airstamp)
  if (Number.isNaN(d.getTime())) return undefined
  const mins = d.getMinutes()
  let h = d.getHours()
  const ap = h >= 12 ? 'pm' : 'am'
  h = h % 12 || 12
  return mins === 0 ? `${h}${ap}` : `${h}:${String(mins).padStart(2, '0')}${ap}`
}

/**
 * The earlier of two plain release dates ("YYYY-MM-DD"), ignoring any that are
 * absent. Used to show the earliest known release across sources — e.g. a
 * streaming drop (from TVmaze) that precedes the later linear-network date (TMDB).
 * Both are bare date strings, so the comparison has no timezone ambiguity.
 */
export function earlierDate(
  a: string | null | undefined,
  b: string | null | undefined,
): string | undefined {
  const x = a || undefined
  const y = b || undefined
  if (x && y) return x < y ? x : y
  return x ?? y
}

/** When an upcoming episode airs: "today at 7:00p" (precise time) or the date. */
export function airTimeOrDate(airDate: string | null | undefined, airstamp?: string): string {
  if (airsToday(airstamp)) {
    const t = compactAirTime(airstamp)
    if (t) return `today at ${t}`
  }
  return airDate ?? 'TBA'
}
