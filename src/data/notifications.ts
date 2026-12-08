import { compactAirTime, earlierDate } from '../utils/airTime'
import { flavorLine } from './notifyFlavor'

// ---------------------------------------------------------------------------
// "Airing soon" notifications. No backend, so delivery is best-effort:
//  - Chromium (Android Chrome, desktop Chrome/Edge): the Notification Triggers
//    API fires scheduled notifications even when the app is closed.
//  - Elsewhere (iOS Safari, Firefox): no background scheduling for web apps
//    without a push server, so we fall back to in-app timers that only fire
//    while the app is open.
// One notification is shown per upcoming show/game (never combined), so each keeps
// its own flavor voice, poster, and "mark watched" action for that exact episode.
// ---------------------------------------------------------------------------

const ENABLED_KEY = 'tvtracker.notify'
export const LEAD_MS = 15 * 60 * 1000 // notify 15 minutes before air time
const WINDOW_MS = 8 * 24 * 60 * 60 * 1000 // schedule up to 8 days out
const MAX_TIMER_MS = 24 * 60 * 60 * 1000 // in-app fallback only covers the next day

export type NotifyPermission = 'granted' | 'denied' | 'default' | 'unsupported'

export function notificationsSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'Notification' in window &&
    'serviceWorker' in navigator
  )
}

/** True where the browser can fire scheduled notifications while closed. */
export function supportsTriggers(): boolean {
  return typeof window !== 'undefined' && 'TimestampTrigger' in window
}

export function notifyPermission(): NotifyPermission {
  if (!notificationsSupported()) return 'unsupported'
  return Notification.permission as NotifyPermission
}

export function isNotifyEnabled(): boolean {
  try {
    return localStorage.getItem(ENABLED_KEY) === '1'
  } catch {
    return false
  }
}

export function setNotifyEnabled(on: boolean): void {
  try {
    localStorage.setItem(ENABLED_KEY, on ? '1' : '0')
  } catch {
    // ignore
  }
  try {
    window.dispatchEvent(new CustomEvent('tvtracker:notify'))
  } catch {
    // ignore
  }
}

/** Ask the OS/browser for permission. Returns the resulting permission. */
export async function requestNotifyPermission(): Promise<NotifyPermission> {
  if (!notificationsSupported()) return 'unsupported'
  try {
    return (await Notification.requestPermission()) as NotifyPermission
  } catch {
    return Notification.permission as NotifyPermission
  }
}

// --- Grouping ---------------------------------------------------------------

/** One upcoming episode (or game) that could be notified about. */
export interface AiringEntry {
  /** TrackedItem id (e.g. "show:1396") — keys the bespoke flavor lines. */
  itemId: string
  showTitle: string
  season: number
  episode: number
  epName?: string
  /** Precise air time (full ISO datetime, Trakt- or TVmaze-sourced). May be absent
   *  when only a plain date is known; then the plain date drives scheduling. */
  airstamp?: string
  /** TMDB's plain "YYYY-MM-DD" air date (shows). Sometimes earlier than the precise
   *  airstamp's source — we notify on the EARLIEST known release, matching the
   *  Library/Recent/Upcoming views. */
  airDate?: string | null
  /** TVmaze's plain "YYYY-MM-DD" release date (shows); another earliest candidate. */
  altDate?: string | null
  /** 'game' formats as "Team · matchup" (no SxEx) and titles the notification for
   *  sports; omitted/'episode' keeps the show wording. */
  kind?: 'episode' | 'game'
  /** TMDB genre names, for genre-matched flavor text. */
  genres?: string[]
  /** ESPN league key (e.g. "college-football") for sport flavor; games only. */
  league?: string
  /** Poster image URL, shown as the notification icon. */
  poster?: string
}

/** One notification for one upcoming show/game. */
export interface NotifyGroup {
  tag: string
  fireAt: number
  title: string
  body: string
  /** Per-notification icon (the show's poster); falls back to the app icon. */
  icon?: string
  /** The episode/game to mark from the notification's "Mark watched" action. */
  mark?: { itemId: string; season: number; episode: number }
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

/**
 * The moment an episode/game actually becomes available — the EARLIEST across all
 * known signals, so a notification fires on the real release date rather than a
 * later source's. Matches the Library/Recent/Upcoming "earliest" rule:
 *  - If a precise airstamp exists and no plain date is strictly earlier than its
 *    local day, fire at that precise time.
 *  - If a plain date (TMDB/TVmaze) is strictly before the airstamp's day, the
 *    episode dropped earlier than the precise time claims — fire from that date's
 *    local midnight instead (and if it's already passed, it's filtered out as aired).
 *  - With no airstamp, fall back to the earliest plain date's local midnight.
 * Returns NaN when nothing datable is known.
 */
function airMomentMs(e: AiringEntry): number {
  const stamp = e.airstamp ? Date.parse(e.airstamp) : NaN
  const earliestPlain = earlierDate(e.airDate, e.altDate)
  if (!Number.isNaN(stamp)) {
    if (earliestPlain) {
      const d = new Date(stamp)
      const stampDay = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
      if (earliestPlain < stampDay) {
        // Parse with an explicit time so it's the viewer's local midnight (a bare
        // "YYYY-MM-DD" would be read as UTC and could shift a day).
        const plain = Date.parse(`${earliestPlain}T00:00:00`)
        if (!Number.isNaN(plain)) return plain
      }
    }
    return stamp
  }
  if (earliestPlain) return Date.parse(`${earliestPlain}T00:00:00`)
  return NaN
}

/**
 * Build one notification per upcoming show/game within the window. Each gets its
 * own show-specific flavor line ("Get your gear. NCIS is on soon."), the episode/
 * time in the body, the show's poster as the icon, and a "mark watched" action.
 * Separate notifications (rather than one combined) so every show keeps its own
 * voice — and so the action marks exactly that episode.
 *
 * Scheduling uses the EARLIEST known release across sources (see airMomentMs), so
 * an episode whose earlier date has already passed is treated as aired and skipped
 * rather than firing late on a secondary source's later timestamp.
 */
export function buildNotifyGroups(
  entries: AiringEntry[],
  now = Date.now(),
  windowMs = WINDOW_MS,
): NotifyGroup[] {
  const groups: NotifyGroup[] = []
  for (const e of entries) {
    const at = airMomentMs(e)
    if (Number.isNaN(at) || at <= now || at > now + windowMs) continue
    const time = compactAirTime(e.airstamp) ?? ''
    // Stable per episode (not per airstamp, which can change when a better source
    // arrives) so the flavor line and the notification identity stay put across re-syncs.
    const seed = `${e.season}:${e.episode}`
    const title = flavorLine(
      { itemId: e.itemId, title: e.showTitle, genres: e.genres, kind: e.kind, league: e.league },
      seed,
    )
    const detail =
      e.kind === 'game'
        ? e.epName || e.showTitle
        : `S${e.season}E${e.episode}${e.epName ? ` · ${e.epName}` : ''}`
    groups.push({
      // One per show+episode; the stale-close sweep still matches on the "airing-" prefix.
      tag: `airing-${e.itemId}-${seed}`,
      fireAt: at - LEAD_MS,
      title,
      body: time ? `${detail} · at ${time}` : detail,
      icon: e.poster,
      mark: { itemId: e.itemId, season: e.season, episode: e.episode },
    })
  }
  return groups.sort((a, b) => a.fireAt - b.fireAt)
}

// --- Scheduling (side effects) ---------------------------------------------

let fallbackTimers: number[] = []

function notifyOptions(group: NotifyGroup): NotificationOptions {
  const base = import.meta.env.BASE_URL
  return {
    body: group.body,
    tag: group.tag,
    renotify: true,
    // A single show's poster personalizes the notification; otherwise the app icon.
    icon: group.icon || `${base}pwa-192.png`,
    // Big "hero" image (Windows/Edge + Android Chrome; iOS ignores it). The poster
    // is portrait, so platforms center-crop it to a landscape band.
    image: group.icon,
    // A monochrome, transparent silhouette — Android tints the badge's alpha mask
    // one system color, so the full-color app icon would show as a solid square.
    badge: `${base}notify-badge.png`,
    // "Mark watched" button (Android/desktop Chrome; iOS ignores actions). The SW
    // queues the mark on tap, so it applies even when the app is closed.
    actions: group.mark ? [{ action: 'watched', title: '✓ Mark watched' }] : [],
    data: { url: `${window.location.origin}${base}#/upcoming`, mark: group.mark },
  } as NotificationOptions
}

/**
 * Reconcile the scheduled notifications with the current upcoming groups. Safe to
 * call repeatedly — it's keyed by a stable tag per air time, and clears timers /
 * stale pending notifications first.
 */
export async function syncNotifications(groups: NotifyGroup[]): Promise<void> {
  // Clear any in-app timers from a previous sync.
  for (const id of fallbackTimers) clearTimeout(id)
  fallbackTimers = []

  if (!notificationsSupported() || notifyPermission() !== 'granted' || !isNotifyEnabled()) {
    return
  }

  let reg: ServiceWorkerRegistration
  try {
    reg = await navigator.serviceWorker.ready
  } catch {
    return
  }

  if (supportsTriggers()) {
    // Close stale scheduled notifications (those we no longer want).
    const wanted = new Set(groups.map((g) => g.tag))
    try {
      const pending = await reg.getNotifications({
        includeTriggered: true,
      } as GetNotificationOptions & { includeTriggered: boolean })
      for (const n of pending) {
        if (n.tag.startsWith('airing-') && !wanted.has(n.tag)) n.close()
      }
    } catch {
      // getNotifications with triggers isn't universally supported — ignore.
    }
    const Trigger = (window as unknown as { TimestampTrigger: new (t: number) => unknown })
      .TimestampTrigger
    for (const g of groups) {
      try {
        await reg.showNotification(g.title, {
          ...notifyOptions(g),
          showTrigger: new Trigger(Math.max(g.fireAt, Date.now())),
        } as NotificationOptions)
      } catch {
        // ignore a single failed schedule
      }
    }
    return
  }

  // Fallback: in-app timers (fire only while the app stays open).
  for (const g of groups) {
    const delay = g.fireAt - Date.now()
    if (delay > MAX_TIMER_MS) continue // too far out; re-scheduled on next open
    const id = window.setTimeout(
      () => {
        void reg.showNotification(g.title, notifyOptions(g))
      },
      Math.max(0, delay),
    )
    fallbackTimers.push(id)
  }
}

/** Cancel everything (used when the user turns notifications off). */
export async function clearAllNotifications(): Promise<void> {
  for (const id of fallbackTimers) clearTimeout(id)
  fallbackTimers = []
  try {
    const reg = await navigator.serviceWorker.ready
    const pending = await reg.getNotifications({
      includeTriggered: true,
    } as GetNotificationOptions & { includeTriggered: boolean })
    for (const n of pending) if (n.tag.startsWith('airing-')) n.close()
  } catch {
    // ignore
  }
}
