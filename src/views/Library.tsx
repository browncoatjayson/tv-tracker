import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react'
import { useQueries } from '@tanstack/react-query'
import { useLiveQuery } from 'dexie-react-hooks'
import { Link } from 'react-router-dom'
import { db } from '../data/db'
import { hasAired, imageUrl, languageKind } from '../api/tmdb'
import { leagueByKey } from '../api/espn'
import { sportAirState } from '../data/sports'
import { getTvmazeEpisodesByImdb } from '../api/tvmaze'
import { airsToday, compactAirTime, earlierDate, hasAiredByEarliest, hasAiredByTime } from '../utils/airTime'
import { markEpisode, markMovieWatched, seenState, setEpisodeWatchCount, setItemMeta, toggleFavorite } from '../data/library'
import { getTvDetailsCached } from '../data/episodeCache'
import { fetchMovieMusic } from '../data/titleMeta'
import type {
  CachedEpisode,
  CustomList,
  EpisodeState,
  TitleMeta,
  TrackedItem,
  WatchStatus,
} from '../data/types'
import { matchesFilter, parseQuery } from '../utils/filter'
import { WATCH_NEXT_LINK, useWatchNextFav } from '../data/watchNext'
import ListCollage from '../components/ListCollage'
import WatchNextPoster from '../components/WatchNextCard'
import { usePersistentFilter } from '../hooks/usePersistentFilter'
import { useCachedAirstamps } from '../hooks/useShowAirstamps'
import { useTrackedItems } from '../hooks/useTrackedItems'
import FilterBar from '../components/FilterBar'
import SectionDivider from '../components/SectionDivider'
import WelcomeScreen from '../components/WelcomeScreen'

// Session flag (resets on reload = a fresh launch): once the welcome is dismissed
// we don't re-pop it when navigating back to an (still-empty) Library.
let welcomeSeen = false

const STATUS_ORDER: WatchStatus[] = ['watching', 'watchlist', 'completed', 'dropped']
const STATUS_LABEL: Record<WatchStatus, string> = {
  watching: 'Watching',
  watchlist: 'Watchlist',
  completed: 'Completed',
  dropped: 'Dropped',
}

type SortKey = 'title' | 'premiere' | 'lastEpisode' | 'rating'
const SORT_LABEL: Record<SortKey, string> = {
  title: 'Title (A–Z)',
  premiere: 'Premiere date (newest)',
  lastEpisode: 'Last episode date (newest)',
  rating: 'Rating (highest)',
}

/** One rendered group of titles (a status, or Favorites). */
interface Section {
  key: string
  label: string
  items: TrackedItem[]
  /** Gets a "Hide" toggle in the full view so you can tuck it away (In Hiatus,
   *  Completed, Dropped). */
  collapsible?: boolean
  /** Extra cards shown before the items (Favorites: the Watch Next shortcut and
   *  favorited lists, which aren't TrackedItems). Full view / collapsed view. */
  leadingCards?: ReactNode[]
  leadingChips?: ReactNode[]
  /** Count of the leading cards, added to the section's header total. */
  leadingCount?: number
}

/** Placeholder emoji for a title (sports use their league icon). */
function mediaEmoji(i: TrackedItem): string {
  if (i.mediaType === 'sport') return leagueByKey(i.sport?.league)?.emoji ?? '🏅'
  return i.mediaType === 'movie' ? '🎬' : '📺'
}

/** Card image: a team logo (full URL) for sports, else the TMDB poster. */
function cardImg(i: TrackedItem, size?: string): string | undefined {
  return i.mediaType === 'sport' ? i.sport?.logo : imageUrl(i.posterPath, size)
}

/** The poster artwork for a library card. Sports show the team logo over a faint
 *  league-emoji watermark (like the detail hero) so two teams you follow in
 *  different sports read apart at a glance; everything else is its TMDB poster. */
function CardArt({ item }: { item: TrackedItem }) {
  const src = cardImg(item)
  if (item.mediaType === 'sport') {
    const emoji = leagueByKey(item.sport?.league)?.emoji ?? '🏅'
    return (
      <div className="poster-card__img sport-poster">
        <span className="sport-poster__mark" aria-hidden="true">
          {emoji}
        </span>
        {src ? (
          <img className="sport-poster__logo" src={src} alt="" loading="lazy" />
        ) : (
          <span className="sport-poster__logo sport-poster__logo--ph">{emoji}</span>
        )}
      </div>
    )
  }
  return src ? (
    <img className="poster-card__img" src={src} alt="" loading="lazy" />
  ) : (
    <div className="poster-card__img poster-card__img--placeholder">{mediaEmoji(item)}</div>
  )
}

function readFlag(key: string): boolean {
  try {
    return localStorage.getItem(key) === '1'
  } catch {
    return false
  }
}

const HIDDEN_KEY = 'tvtracker.libraryHidden'

/** Section keys the user has collapsed. Dropped is hidden by default (until the
 *  user has saved a preference of their own). */
function readHidden(): Set<string> {
  try {
    const raw = localStorage.getItem(HIDDEN_KEY)
    if (raw) return new Set(JSON.parse(raw) as string[])
  } catch {
    // ignore
  }
  return new Set(['dropped'])
}

/** Which release states a title belongs to (for the Released filter). A show can
 *  be both — aired episodes (lastAirDate) plus upcoming ones (future nextAirDate).
 *  Returns undefined when nothing is known yet, so the filter leaves it alone. */
function titleReleasedStates(i: TrackedItem): ('aired' | 'upcoming')[] | undefined {
  const today = new Date().toISOString().slice(0, 10)
  const states: ('aired' | 'upcoming')[] = []
  if (i.lastAirDate) states.push('aired')
  if (i.nextAirDate && i.nextAirDate > today) states.push('upcoming')
  return states.length ? states : undefined
}

/** Compact label for a not-yet-aired next episode: "at 7:00p" when it airs later
 *  today (keeping the episode code readable), otherwise the plain date. */
function formatNextAir(airDate: string | null, airstamp?: string): string {
  if (airsToday(airstamp)) {
    const t = compactAirTime(airstamp)
    if (t) return `at ${t}`
  }
  return airDate ?? 'TBA'
}

function comparator(sort: SortKey): (a: TrackedItem, b: TrackedItem) => number {
  switch (sort) {
    case 'premiere':
      // Newest first; items without a year sort last.
      return (a, b) => (b.year ?? -Infinity) - (a.year ?? -Infinity) || a.title.localeCompare(b.title)
    case 'lastEpisode': {
      // Sort by the last *aired* episode date (shows) / release date (movies),
      // newest first. Titles with nothing aired yet (unaired shows, unreleased
      // movies, or not-yet-indexed) have no date and sort to the end, alphabetically.
      return (a, b) => {
        const ka = a.lastAirDate ?? ''
        const kb = b.lastAirDate ?? ''
        if (ka && kb) return kb.localeCompare(ka) || a.title.localeCompare(b.title)
        if (ka) return -1
        if (kb) return 1
        return a.title.localeCompare(b.title)
      }
    }
    case 'rating':
      // Highest TMDB rating first; unrated titles sort to the end, alphabetically.
      return (a, b) =>
        (b.tmdbRating ?? -Infinity) - (a.tmdbRating ?? -Infinity) || a.title.localeCompare(b.title)
    default:
      return (a, b) => a.title.localeCompare(b.title)
  }
}

export default function Library() {
  const items = useTrackedItems()
  // Favorited custom lists + the "Watch Next" shortcut — surfaced as extra cards
  // at the top of the Favorites section (browse mode only).
  const favLists = useLiveQuery(
    () =>
      db.lists
        .filter((l) => !!l.favorite)
        .toArray()
        .then((rows) => rows.sort((a, b) => b.updatedAt - a.updatedAt)),
    [],
  )
  const watchNextFav = useWatchNextFav()
  const [welcomeDismissed, setWelcomeDismissed] = useState(() => welcomeSeen)
  const dismissWelcome = () => {
    welcomeSeen = true
    setWelcomeDismissed(true)
  }
  const [query, setQuery] = usePersistentFilter('tvtracker.filter.library')
  const [sort, setSort] = useState<SortKey>(() => {
    try {
      const v = localStorage.getItem('tvtracker.librarySort')
      if (v === 'title' || v === 'premiere' || v === 'lastEpisode' || v === 'rating') return v
    } catch {
      // ignore
    }
    return 'title'
  })
  // Compact "collapsed" layout, and which groups are tucked away.
  const [collapsed, setCollapsed] = useState(() => readFlag('tvtracker.libraryCollapsed'))
  const [hidden, setHidden] = useState<Set<string>>(readHidden)
  // "Now" captured once per mount (stable across renders; plenty fresh for the
  // 14-day hiatus window) — avoids calling Date impurely during render.
  const [now] = useState(() => Date.now())
  const [today] = useState(() => new Date().toISOString().slice(0, 10))
  const toggleHidden = (key: string, v: boolean) =>
    setHidden((prev) => {
      const next = new Set(prev)
      if (v) next.add(key)
      else next.delete(key)
      return next
    })
  useEffect(() => {
    try {
      localStorage.setItem('tvtracker.librarySort', sort)
    } catch {
      // ignore
    }
  }, [sort])
  useEffect(() => {
    try {
      localStorage.setItem('tvtracker.libraryCollapsed', collapsed ? '1' : '0')
    } catch {
      // ignore
    }
  }, [collapsed])
  useEffect(() => {
    try {
      localStorage.setItem(HIDDEN_KEY, JSON.stringify([...hidden]))
    } catch {
      // ignore
    }
  }, [hidden])

  // Episode-name matches from the local cache (populated as shows are viewed /
  // the calendar loads). Coverage grows with use; shows never opened won't match.
  const episodeMatches = useLiveQuery<CachedEpisode[]>(() => {
    const qq = parseQuery(query).text
    if (qq.length < 2) return Promise.resolve([] as CachedEpisode[])
    return db.episodeCache.filter((e) => e.name.toLowerCase().includes(qq)).toArray()
  }, [query])

  // Cached soundtracks for the library's movies, so the `song:` filter can match a
  // movie by a track or artist on its soundtrack. Keyed by item id; coverage grows
  // as soundtracks are looked up (on a detail view, or the background fill below).
  const movieIds = (items ?? []).filter((i) => i.mediaType === 'movie').map((i) => i.id)
  const movieIdsKey = movieIds.join('|')
  const musicMeta = useLiveQuery<TitleMeta[]>(
    () =>
      movieIds.length
        ? db.titleMeta.where('id').anyOf(movieIds).toArray()
        : Promise.resolve([] as TitleMeta[]),
    [movieIdsKey],
  )
  // id -> search terms (each song's title + artist) for the matcher.
  const songsByItem = new Map<string, string[]>()
  for (const m of musicMeta ?? []) {
    if (!m.music?.length) continue
    const terms: string[] = []
    for (const t of m.music) {
      if (t.title) terms.push(t.title)
      if (t.artist) terms.push(t.artist)
    }
    if (terms.length) songsByItem.set(m.id, terms)
  }
  // When a song: filter is active, progressively fetch soundtracks for library
  // movies that haven't been looked up yet, so the filter reaches titles the user
  // never opened. The MusicBrainz client serializes + paces these (and caches even
  // empty results), so this quietly fills in and then settles. Results appear live
  // as each lands (musicMeta is a live query). Scoped to movies only — show/episode
  // music isn't wired yet.
  const songActive = parseQuery(query).songs.length > 0
  // Movies whose soundtrack has actually been looked up (musicFetchedAt is set even
  // for an empty result, so "nothing found" isn't re-queried). A titleMeta record
  // may exist from an editions fetch with no music yet, so the timestamp — not the
  // record's presence — is the signal.
  const musicFetchedIds = new Set(
    (musicMeta ?? []).filter((m) => m.musicFetchedAt !== undefined).map((m) => m.id),
  )
  const moviesNeedingMusic =
    songActive && musicMeta !== undefined
      ? (items ?? []).filter((i) => i.mediaType === 'movie' && !musicFetchedIds.has(i.id))
      : []
  const needMusicKey = moviesNeedingMusic.map((i) => i.id).join('|')
  useEffect(() => {
    if (!songActive) return
    // Kick off a bounded batch, not the whole list — the MusicBrainz client paces
    // its calls, but the preceding TMDB + Wikidata lookups aren't, so firing every
    // missing movie at once would burst those. Each success shrinks the list and
    // re-runs this effect (musicMeta is live), so the fill self-continues; a
    // transient failure leaves the movie uncached and it's retried on a later pass.
    for (const i of moviesNeedingMusic.slice(0, 8)) void fetchMovieMusic(i.id, i.tmdbId)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [songActive, needMusicKey])

  // For the Watching section's "next episode" card: cached episodes + watched
  // state for the shows currently being watched (scoped, so it stays light).
  const watchingIds = (items ?? [])
    .filter(
      (i) => i.status === 'watching' && (i.mediaType === 'show' || i.mediaType === 'sport'),
    )
    .map((i) => i.id)
  // Sport items cache games across every season the user has browsed, but the
  // Library card should only reflect the current/upcoming season — so a team
  // whose current season is fully watched surfaces its next game, not a stale
  // unwatched game left over from a past season.
  const sportIds = new Set(
    (items ?? []).filter((i) => i.mediaType === 'sport').map((i) => i.id),
  )

  // A completed show can be mid-rewatch: it keeps status 'completed', but we want
  // it back in "Watching" with its next un-rewatched episode. Detect that from the
  // episode counts of every completed show (cheap — the app already loads the full
  // states table for badges). A pass is on when either the cold-start flag is set,
  // or some episode has been seen more times than the baseline (min) count.
  const completedShowIds = (items ?? [])
    .filter((i) => i.status === 'completed' && i.mediaType === 'show')
    .map((i) => i.id)
  const completedKey = completedShowIds.join('|')
  const completedStates = useLiveQuery<EpisodeState[]>(
    () =>
      completedShowIds.length
        ? db.episodeStates.where('itemId').anyOf(completedShowIds).toArray()
        : Promise.resolve([] as EpisodeState[]),
    [completedKey],
  )
  // itemId → baseline (completed-pass count) for shows with an active rewatch.
  const rewatchBaseline = new Map<string, number>()
  {
    const flagById = new Map((items ?? []).map((i) => [i.id, i.rewatching]))
    const byItem = new Map<string, EpisodeState[]>()
    for (const s of completedStates ?? []) {
      if (!s.watched) continue
      const arr = byItem.get(s.itemId) ?? []
      arr.push(s)
      byItem.set(s.itemId, arr)
    }
    for (const [id, arr] of byItem) {
      let min = Infinity
      let max = 0
      for (const s of arr) {
        const c = s.watchCount ?? 1
        if (c < min) min = c
        if (c > max) max = c
      }
      const baseline = min === Infinity ? 0 : min
      if (max > baseline || flagById.get(id)) rewatchBaseline.set(id, baseline)
    }
  }
  const rewatchingIds = new Set(rewatchBaseline.keys())

  // Episode cards (next-episode strip) cover both the watching shows and any
  // completed show mid-rewatch.
  const cardIds = [...watchingIds, ...rewatchingIds]
  const watchingKey = cardIds.join('|')
  const watchingEpisodes = useLiveQuery<CachedEpisode[]>(
    () =>
      cardIds.length
        ? db.episodeCache.where('itemId').anyOf(cardIds).toArray()
        : Promise.resolve([] as CachedEpisode[]),
    [watchingKey],
  )
  const watchingStates = useLiveQuery<EpisodeState[]>(
    () =>
      watchingIds.length
        ? db.episodeStates.where('itemId').anyOf(watchingIds).toArray()
        : Promise.resolve([] as EpisodeState[]),
    [watchingIds.join('|')],
  )
  // Precise air times (from TVmaze) for the watching shows, so the next-episode
  // strip can tell "airs later today" from "already aired". Matched by IMDb id,
  // keyed per item by "season:episode". Cached 24h and shared with Upcoming.
  const watchingImdb = (items ?? []).filter(
    (i) => i.status === 'watching' && i.mediaType === 'show' && i.imdbId,
  )
  const tvmazeResults = useQueries({
    queries: watchingImdb.map((s) => ({
      queryKey: ['tvmaze', s.imdbId],
      queryFn: () => getTvmazeEpisodesByImdb(s.imdbId as string),
      staleTime: 1000 * 60 * 60 * 24,
    })),
  })
  const airstampByItem = new Map<string, Map<string, string>>()
  // TVmaze release DATES (the streaming/primary date, often earlier than TMDB's).
  const airdateByItem = new Map<string, Map<string, string>>()
  watchingImdb.forEach((s, i) => {
    const eps = tvmazeResults[i]?.data
    if (!eps) return
    const m = new Map<string, string>()
    const dm = new Map<string, string>()
    for (const e of eps) {
      if (e.airstamp) m.set(`${e.season}:${e.number}`, e.airstamp)
      if (e.airdate) dm.set(`${e.season}:${e.number}`, e.airdate)
    }
    airstampByItem.set(s.id, m)
    airdateByItem.set(s.id, dm)
  })
  // Prefer precise Trakt times cached on the episode rows over TVmaze (which
  // fills a noon-UTC placeholder for streaming shows).
  const cachedStamp = useCachedAirstamps(watchingImdb.map((s) => s.id))
  const airstampOf = (itemId: string, season: number, episode: number): string | undefined =>
    cachedStamp(itemId, season, episode) ?? airstampByItem.get(itemId)?.get(`${season}:${episode}`)
  const airdateOf = (itemId: string, season: number, episode: number): string | undefined =>
    airdateByItem.get(itemId)?.get(`${season}:${episode}`)

  const watchedEpKeys = new Set(
    (watchingStates ?? []).filter((s) => s.watched).map((s) => `${s.itemId}:${s.season}:${s.episode}`),
  )
  // Per-episode state for rewatching shows, so the next-episode strip can tell a
  // not-yet-rewatched episode (count at the baseline) from one already seen again.
  const rewatchStateByKey = new Map<string, EpisodeState>()
  for (const s of completedStates ?? []) {
    if (rewatchingIds.has(s.itemId)) rewatchStateByKey.set(`${s.itemId}:${s.season}:${s.episode}`, s)
  }
  const epByItem = new Map<string, CachedEpisode[]>()
  for (const e of watchingEpisodes ?? []) {
    if (e.season === 0) continue // skip specials
    const arr = epByItem.get(e.itemId) ?? []
    arr.push(e)
    epByItem.set(e.itemId, arr)
  }
  const sortedEps = (itemId: string): CachedEpisode[] => {
    const eps = (epByItem.get(itemId) ?? [])
      .slice()
      .sort((a, b) => a.season - b.season || a.episode - b.episode)
    // For a team, restrict to its latest cached season (year) only.
    if (sportIds.has(itemId) && eps.length) {
      const latest = eps[eps.length - 1].season
      return eps.filter((e) => e.season === latest)
    }
    return eps
  }
  // A sport game ESPN left uncompleted after its date passed can't be watched and
  // isn't really upcoming, so it shouldn't become the "next game" card.
  const isUnairedSportAnomaly = (itemId: string, e: CachedEpisode): boolean =>
    sportIds.has(itemId) && sportAirState(e.airDate, e.completed) === 'unaired'
  const nextUnwatched = (itemId: string): CachedEpisode | null => {
    const baseline = rewatchBaseline.get(itemId)
    return (
      sortedEps(itemId).find((e) => {
        if (isUnairedSportAnomaly(itemId, e)) return false
        const key = `${e.itemId}:${e.season}:${e.episode}`
        // Rewatch: the next episode is the first aired, non-skipped one still at
        // the baseline count (not yet re-watched this pass).
        if (baseline != null) {
          const st = rewatchStateByKey.get(key)
          if (st?.skipped) return false
          return (st?.watchCount ?? (st?.watched ? 1 : 0)) <= baseline
        }
        return !watchedEpKeys.has(key)
      }) ?? null
    )
  }
  // The next episode still to air — used when filtering to upcoming, so the card
  // answers "when's it back?" instead of pointing at an already-aired episode.
  // (Past-dated sport anomalies are already excluded: their date has passed.)
  const nextUpcoming = (itemId: string): CachedEpisode | null =>
    sortedEps(itemId).find((e) => !hasAired(e.airDate)) ?? null

  // "In hiatus": a returning show you're fully caught up on (every aired episode
  // watched or skipped) AND with no new episode airing soon — i.e. the season's
  // over and you're waiting. A show whose next episode is imminent is still
  // actively airing, so it stays in Watching even when you're momentarily caught
  // up. (Needs cached episodes, so an un-indexed show stays in Watching.)
  const HIATUS_SOON_MS = 14 * 24 * 60 * 60 * 1000
  const seenEpKeys = new Set(
    (watchingStates ?? [])
      .filter((s) => s.watched || s.skipped)
      .map((s) => `${s.itemId}:${s.season}:${s.episode}`),
  )
  const isHiatus = (i: TrackedItem): boolean => {
    if (i.mediaType !== 'show' || i.ended !== false) return false
    const eps = sortedEps(i.id)
    if (eps.length === 0) return false
    const caughtUp = !eps.some(
      (e) =>
        !seenEpKeys.has(`${e.itemId}:${e.season}:${e.episode}`) &&
        hasAiredByTime(e.airDate, airstampOf(i.id, e.season, e.episode)),
    )
    if (!caughtUp) return false
    // An episode airing within the next couple of weeks = actively in-season.
    const upcoming = nextUpcoming(i.id)?.airDate ?? undefined
    const scheduled = i.nextAirDate && i.nextAirDate >= today ? i.nextAirDate : undefined
    const next = upcoming ?? scheduled
    if (next && Date.parse(next) - now <= HIATUS_SOON_MS) return false
    return true
  }
  const hiatusIds = new Set((items ?? []).filter(isHiatus).map((i) => i.id))

  // Re-verify the next-episode date for caught-up returning shows we're about to
  // shelve in Hiatus. A show that's actually back in season — but whose stored
  // nextAirDate is stale or missing — would otherwise sit in Hiatus until you opened
  // its detail page (which refreshes the date) and came back. We refetch TMDB's next
  // episode here and write it back; the live query then re-runs the hiatus check with
  // fresh data, so the show leaves Hiatus on its own. Shows with a missing/past stored
  // date (the likeliest to be wrong) are checked first; bounded so a big caught-up
  // library doesn't burst TMDB, with the rest picked up next render as fixed ones drop out.
  const hiatusStaleRank = (i: TrackedItem) => (!i.nextAirDate || i.nextAirDate < today ? 0 : 1)
  const hiatusToVerify = (items ?? [])
    .filter((i) => i.mediaType === 'show' && i.ended === false && !!i.tmdbId && hiatusIds.has(i.id))
    .sort((a, b) => hiatusStaleRank(a) - hiatusStaleRank(b))
    .slice(0, 12)
  const hiatusDetailResults = useQueries({
    queries: hiatusToVerify.map((s) => ({
      queryKey: ['tv', s.tmdbId],
      queryFn: () => getTvDetailsCached(s.id, s.tmdbId as number),
      staleTime: 1000 * 60 * 60,
    })),
  })
  const hiatusDateSig = hiatusToVerify
    .map((s, i) => {
      const d = hiatusDetailResults[i]?.data
      return `${s.id}|${d?.last_episode_to_air?.air_date ?? ''}|${d?.next_episode_to_air?.air_date ?? ''}`
    })
    .join(',')
  useEffect(() => {
    hiatusToVerify.forEach((s, i) => {
      const d = hiatusDetailResults[i]?.data
      if (!d) return
      const last = d.last_episode_to_air?.air_date ?? undefined
      const next = d.next_episode_to_air?.air_date ?? undefined
      if (last !== s.lastAirDate || next !== s.nextAirDate) {
        void setItemMeta(s.id, { lastAirDate: last, nextAirDate: next })
      }
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hiatusDateSig])

  if (items === undefined) return <p className="muted">Loading…</p>

  if (items.length === 0) {
    // Welcome takes over an empty library on launch; once dismissed, the plain
    // empty-state hint shows beneath it.
    if (!welcomeDismissed) return <WelcomeScreen onClose={dismissWelcome} />
    return (
      <div className="empty-state">
        <p className="empty-state__emoji">📺</p>
        <h2>Your library is empty</h2>
        <p className="muted">
          Head to <Link to="/search">Search</Link> to add the first show or movie.
        </p>
      </div>
    )
  }

  const sorted = [...items].sort(comparator(sort))
  const parsed = parseQuery(query)
  const searching = query.trim().length > 0

  // When filtering to upcoming-only, the watching card points at the next episode
  // still to air (not the next unwatched one, which may already be out).
  const upcomingOnly = parsed.released.length === 1 && parsed.released[0] === 'upcoming'
  const pickNextEp = upcomingOnly ? nextUpcoming : nextUnwatched
  // For a show mid-rewatch, the card's ✓ bumps the next episode into the current
  // pass (baseline + 1) rather than a plain mark. undefined = not rewatching.
  const rewatchBaselineOf = (id: string): number | undefined => rewatchBaseline.get(id)

  // Fallback for the Watching card: a show kept out of Hiatus because its next
  // episode is coming soon (nextAirDate) but not yet in the episode cache would
  // otherwise read "Nothing scheduled". Surface that known air date instead, so
  // the card agrees with the hiatus logic (both already consider nextAirDate).
  const scheduledAir = (i: TrackedItem): string | undefined =>
    i.mediaType === 'show' && i.nextAirDate && i.nextAirDate >= today ? i.nextAirDate : undefined

  // When searching, keep only titles matching the query/filters; otherwise all.
  const matched = searching
    ? sorted.filter((i) =>
        matchesFilter(
          {
            title: i.title,
            // Edition labels (e.g. "Once Upon a Deadpool") so searching an
            // alternate version's name surfaces the base movie.
            extraText: i.aliases?.join(' · '),
            genres: i.genres,
            providers: i.providers,
            cast: i.cast,
            songs: songsByItem.get(i.id),
            mediaType: i.mediaType,
            ended: i.ended,
            seen: seenState(i.status),
            language: languageKind(i.language),
            year: i.year,
            series: i.series,
            universe: i.universe,
            team: i.sport?.teamName,
            league: i.sport?.league,
            leagueLabel: leagueByKey(i.sport?.league)?.label,
            // A title can be both: a mid-run show has aired episodes (lastAirDate)
            // AND upcoming ones (nextAirDate). Unknown (not indexed) → undefined.
            releasedStates: titleReleasedStates(i),
            hiatus: hiatusIds.has(i.id),
            runtime: i.runtime,
            rating: i.tmdbRating,
          },
          parsed,
        ),
      )
    : sorted

  // Keep the status groups in both modes so results stay in context. Favorites
  // get their own section only when browsing (not mixed into search results).
  // Favorited lists + the Watch Next shortcut lead the Favorites section (browse
  // mode only — they aren't TrackedItems and aren't mixed into search results).
  const specialFavCards: ReactNode[] = []
  const specialFavChips: ReactNode[] = []
  if (!searching) {
    if (watchNextFav) {
      specialFavCards.push(
        <li key="__wn" className="poster-cell watching-cell">
          <Link
            to={WATCH_NEXT_LINK}
            className="watching-art"
            title="Watch Next — a random pick from your library"
            aria-label="Watch Next"
          >
            <WatchNextPoster className="poster-card__img" />
          </Link>
          <div className="next-ep next-ep--empty">
            <span className="next-ep__label">Randomize</span>
          </div>
          <Link
            to={WATCH_NEXT_LINK}
            className="poster-card__title watching-title"
            title="Watch Next"
          >
            Watch Next
          </Link>
        </li>,
      )
      specialFavChips.push(
        <Link key="__wn" to={WATCH_NEXT_LINK} className="lib-chip" title="Watch Next">
          <WatchNextPoster className="lib-chip__img" />
          <span className="lib-chip__title">Watch Next</span>
        </Link>,
      )
    }
    for (const list of favLists ?? []) {
      specialFavCards.push(<FavListCard key={list.id} list={list} />)
      specialFavChips.push(<FavListChip key={list.id} list={list} />)
    }
  }
  const specialFavCount = specialFavCards.length

  const sections: Section[] = []
  if (!searching) {
    const favs = matched.filter((i) => i.favorite)
    if (favs.length > 0 || specialFavCount > 0)
      sections.push({
        key: 'fav',
        label: '★ Favorites',
        items: favs,
        leadingCards: specialFavCards,
        leadingChips: specialFavChips,
        leadingCount: specialFavCount,
      })
  }
  for (const status of STATUS_ORDER) {
    let group = matched.filter((i) => i.status === status && (searching || !i.favorite))
    if (status === 'watching') {
      // Completed shows mid-rewatch rejoin Watching (they keep status 'completed')
      // so the next un-rewatched episode is front-and-centre. Select both in one
      // pass over `matched` so they stay interleaved in the active sort order,
      // rather than appended after the genuinely-watching titles.
      const combined = matched.filter(
        (i) =>
          (i.status === 'watching' || rewatchingIds.has(i.id)) && (searching || !i.favorite),
      )
      if (combined.length === 0) continue
      // Pull caught-up returning shows out of Watching into their own "In Hiatus"
      // section (right after Watching) to declutter the list of things to watch.
      const active = combined.filter((i) => !hiatusIds.has(i.id))
      const paused = combined.filter((i) => hiatusIds.has(i.id))
      if (active.length > 0) {
        sections.push({ key: 'watching', label: 'Watching', items: active })
      }
      if (paused.length > 0) {
        sections.push({
          key: 'hiatus',
          label: 'In Hiatus',
          items: paused,
          collapsible: true,
        })
      }
      continue
    }
    // A completed show mid-rewatch shows under Watching instead, not here.
    if (status === 'completed') group = group.filter((i) => !rewatchingIds.has(i.id))
    if (group.length === 0) continue
    sections.push({
      key: status,
      label: STATUS_LABEL[status],
      items: group,
      collapsible: status === 'completed' || status === 'dropped',
    })
  }

  // Episode-name matches, one row per episode (only for shows not already matched
  // by title, and still respecting any genre/service/actor/type filter).
  const itemsById = new Map(items.map((i) => [i.id, i]))
  const titleIds = new Set(matched.map((i) => i.id))
  const episodeHits = searching
    ? (episodeMatches ?? [])
        .filter((e) => {
          const it = itemsById.get(e.itemId)
          if (!it || titleIds.has(e.itemId)) return false
          return matchesFilter(
            {
              genres: it.genres,
              providers: it.providers,
              cast: it.cast,
              mediaType: 'show',
              ended: it.ended,
              aired: hasAired(e.airDate),
              runtime: it.runtime,
              rating: it.tmdbRating,
            },
            { ...parsed, text: '' },
          )
        })
        .sort(
          (a, b) => a.itemId.localeCompare(b.itemId) || a.season - b.season || a.episode - b.episode,
        )
        .slice(0, 40)
    : []

  const noMatches = searching && sections.length === 0 && episodeHits.length === 0

  return (
    <div className="library">
      <FilterBar
        value={query}
        onChange={setQuery}
        placeholder="Search for a title"
        hiatusFilter
        songFilter
      >
        <ViewToggle collapsed={collapsed} onChange={setCollapsed} />
        <SortMenu sort={sort} onChange={setSort} />
      </FilterBar>

      {songActive && moviesNeedingMusic.length > 0 && (
        <p className="muted lib-song-indexing">
          Looking up soundtracks… {moviesNeedingMusic.length} to check. Matches appear as they load.
        </p>
      )}

      {noMatches && <p className="muted">No matches for “{query}”.</p>}

      {!noMatches &&
        (collapsed ? (
          <CollapsedList sections={sections} hidden={hidden} onToggleHidden={toggleHidden} />
        ) : (
          sections.map((sec) => (
            <FullSection
              key={sec.key}
              sec={sec}
              hidden={hidden.has(sec.key)}
              onToggleHidden={toggleHidden}
              pickNextEp={pickNextEp}
              rewatchBaselineOf={rewatchBaselineOf}
              scheduledAir={scheduledAir}
              airstampOf={airstampOf}
              airdateOf={airdateOf}
            />
          ))
        ))}

      {episodeHits.length > 0 && (
        <section className="library__section">
          <h2 className="section-title">
            Episode matches <span className="count">{episodeHits.length}</span>
          </h2>
          <ul className="result-list">
            {episodeHits.map((e) => {
              const item = itemsById.get(e.itemId) as TrackedItem
              const aired = hasAired(e.airDate)
              return (
                <li key={e.id} className="result-row">
                  <Link to={`/item/${encodeURIComponent(item.id)}`} className="result-row__link">
                    {imageUrl(item.posterPath, 'w92') ? (
                      <img
                        className="result-row__poster"
                        src={imageUrl(item.posterPath, 'w92')}
                        alt=""
                        loading="lazy"
                      />
                    ) : (
                      <div className="result-row__poster result-row__poster--placeholder">📺</div>
                    )}
                    <div className="result-row__info">
                      <span className="result-row__title">{item.title}</span>
                      <span className="muted upcoming__detail">
                        S{e.season}E{e.episode} · {e.name}
                      </span>
                    </div>
                    {aired ? (
                      <span className="upcoming__date">{e.airDate}</span>
                    ) : (
                      <span className="episode__upcoming">
                        {e.airDate ? `Upcoming · ${e.airDate}` : 'Upcoming'}
                      </span>
                    )}
                  </Link>
                </li>
              )
            })}
          </ul>
        </section>
      )}
    </div>
  )
}

/** A full-size status group: header (+ Hide toggle for Dropped) and a poster grid. */
function FullSection({
  sec,
  hidden,
  onToggleHidden,
  pickNextEp,
  rewatchBaselineOf,
  scheduledAir,
  airstampOf,
  airdateOf,
}: {
  sec: Section
  hidden: boolean
  onToggleHidden: (key: string, v: boolean) => void
  pickNextEp: (id: string) => CachedEpisode | null
  rewatchBaselineOf: (id: string) => number | undefined
  scheduledAir: (i: TrackedItem) => string | undefined
  airstampOf: (itemId: string, season: number, episode: number) => string | undefined
  airdateOf: (itemId: string, season: number, episode: number) => string | undefined
}) {
  // In the full view, collapsible sections (In Hiatus, Completed, Dropped) can be
  // hidden behind a "Hide" toggle.
  const isHidden = !!sec.collapsible && hidden
  const total = sec.items.length + (sec.leadingCount ?? 0)
  return (
    <section className="library__section">
      <h2 className={`section-title${sec.collapsible ? ' section-title--row' : ''}`}>
        {sec.label} <span className="count">{total}</span>
        {sec.collapsible && (
          <label className="lib-hide">
            <input
              type="checkbox"
              checked={hidden}
              onChange={(e) => onToggleHidden(sec.key, e.target.checked)}
            />
            Hide
          </label>
        )}
      </h2>
      {isHidden ? (
        <p className="muted lib-hidden-note">{total} hidden</p>
      ) : (
        <WatchingGrid
          items={sec.items}
          pickNextEp={pickNextEp}
          rewatchBaselineOf={rewatchBaselineOf}
          scheduledAir={scheduledAir}
          airstampOf={airstampOf}
          airdateOf={airdateOf}
          leading={sec.leadingCards}
        />
      )}
    </section>
  )
}

/** Compact layout: every group flows in one wrapping list, each introduced by a
 *  one-card-wide divider with its count and a Hide toggle (mirrors the Cast row). */
function CollapsedList({
  sections,
  hidden,
  onToggleHidden,
}: {
  sections: Section[]
  hidden: Set<string>
  onToggleHidden: (key: string, v: boolean) => void
}) {
  return (
    <div className="lib-collapsed">
      {sections.map((sec) => {
        const isHidden = hidden.has(sec.key)
        return (
          <Fragment key={sec.key}>
            <SectionDivider
              className="section-divider--lib"
              label={sec.label}
              count={sec.items.length + (sec.leadingCount ?? 0)}
              countNoun="Title"
              hidden={isHidden}
              onToggleHide={(v) => onToggleHidden(sec.key, v)}
            />
            {!isHidden && sec.leadingChips}
            {!isHidden && sec.items.map((item) => <LibChip key={item.id} item={item} />)}
          </Fragment>
        )
      })}
    </div>
  )
}

/** A small poster + title card for the collapsed view. */
function LibChip({ item }: { item: TrackedItem }) {
  const poster = cardImg(item, 'w92')
  const isSport = item.mediaType === 'sport'
  return (
    <Link to={`/item/${encodeURIComponent(item.id)}`} className="lib-chip" title={item.title}>
      {poster ? (
        <img
          className={`lib-chip__img${isSport ? ' lib-chip__img--logo' : ''}`}
          src={poster}
          alt=""
          loading="lazy"
        />
      ) : (
        <div className="lib-chip__img lib-chip__img--ph">{mediaEmoji(item)}</div>
      )}
      <span className="lib-chip__title">{item.title}</span>
    </Link>
  )
}

/** A favorited custom list as a full-view card — poster, a "N titles" strip (so it
 *  lines up with the other cards), then the list name. Links to the list page. */
function FavListCard({ list }: { list: CustomList }) {
  const count = `${list.items.length} ${list.items.length === 1 ? 'title' : 'titles'}`
  return (
    <li className="poster-cell watching-cell">
      <Link to={`/list/${list.id}`} className="watching-art" title={list.name} aria-label={list.name}>
        {list.poster ? (
          <img className="poster-card__img" src={list.poster} alt="" loading="lazy" />
        ) : (
          <ListCollage items={list.items} className="poster-card__img" />
        )}
      </Link>
      <div className="next-ep next-ep--empty">
        <span className="next-ep__label">{count}</span>
      </div>
      <Link to={`/list/${list.id}`} className="poster-card__title watching-title" title={list.name}>
        {list.name}
      </Link>
    </li>
  )
}

/** A favorited custom list as a compact collapsed-view chip. */
function FavListChip({ list }: { list: CustomList }) {
  return (
    <Link to={`/list/${list.id}`} className="lib-chip" title={list.name}>
      {list.poster ? (
        <img className="lib-chip__img" src={list.poster} alt="" loading="lazy" />
      ) : (
        <ListCollage items={list.items} className="lib-chip__img" />
      )}
      <span className="lib-chip__title">{list.name}</span>
    </Link>
  )
}

/** Toggle between the full poster grid and the compact collapsed view. */
function ViewToggle({ collapsed, onChange }: { collapsed: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      type="button"
      className={`sort-btn${collapsed ? ' filter-btn--active' : ''}`}
      aria-pressed={collapsed}
      title={collapsed ? 'Full view' : 'Collapsed view'}
      aria-label={collapsed ? 'Switch to full view' : 'Switch to collapsed view'}
      onClick={() => onChange(!collapsed)}
    >
      <svg
        width="18"
        height="18"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <line x1="8" y1="6" x2="21" y2="6" />
        <line x1="8" y1="12" x2="21" y2="12" />
        <line x1="8" y1="18" x2="21" y2="18" />
        <line x1="3" y1="6" x2="3.01" y2="6" />
        <line x1="3" y1="12" x2="3.01" y2="12" />
        <line x1="3" y1="18" x2="3.01" y2="18" />
      </svg>
    </button>
  )
}

/** Icon-only sort control: an up/down-arrows button that opens a small menu. */
function SortMenu({ sort, onChange }: { sort: SortKey; onChange: (s: SortKey) => void }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    function onDown(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div className="sort" ref={ref}>
      <button
        type="button"
        className="sort-btn"
        aria-label="Sort"
        aria-expanded={open}
        title="Sort"
        onClick={() => setOpen((o) => !o)}
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M8 3v18" />
          <path d="M4 7l4-4 4 4" />
          <path d="M16 21V3" />
          <path d="M12 17l4 4 4-4" />
        </svg>
      </button>
      {open && (
        <div className="sort-menu" role="menu">
          {(Object.keys(SORT_LABEL) as SortKey[]).map((k) => (
            <button
              key={k}
              type="button"
              role="menuitemradio"
              aria-checked={sort === k}
              className={`sort-menu__item${sort === k ? ' sort-menu__item--on' : ''}`}
              onClick={() => {
                onChange(k)
                setOpen(false)
              }}
            >
              {SORT_LABEL[k]}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/**
 * The Library card grid, used by every section. Each card has a poster, a favorite
 * star, an info/action strip, and the title — so all cards are the same height and
 * anything can be marked watched without opening its detail page:
 *   • show/team  → next unwatched episode (or game) with a ✓, else its schedule
 *   • watchlist show not yet started → "S1E1" with a ✓ (marking it starts it →
 *     Watching)
 *   • movie → its year with a ✓ (marking it → Completed), or "Watched" once seen
 */
function WatchingGrid({
  items,
  pickNextEp,
  rewatchBaselineOf,
  scheduledAir,
  airstampOf,
  airdateOf,
  leading,
}: {
  items: TrackedItem[]
  pickNextEp: (id: string) => CachedEpisode | null
  rewatchBaselineOf: (id: string) => number | undefined
  scheduledAir: (i: TrackedItem) => string | undefined
  airstampOf: (itemId: string, season: number, episode: number) => string | undefined
  airdateOf: (itemId: string, season: number, episode: number) => string | undefined
  /** Extra cards rendered before the items (Favorites' lists + Randomize). */
  leading?: ReactNode
}) {
  return (
    <ul className="poster-grid">
      {leading}
      {items.map((item) => {
        const to = `/item/${encodeURIComponent(item.id)}`
        return (
          <li key={item.id} className="poster-cell watching-cell">
            <Link to={to} className="watching-art" aria-label={item.title} title={item.title}>
              <CardArt item={item} />
            </Link>
            <button
              className={`fav-star${item.favorite ? ' fav-star--on' : ''}`}
              title={item.favorite ? 'Remove from Favorites' : 'Add to Favorites'}
              aria-label={item.favorite ? 'Remove from Favorites' : 'Add to Favorites'}
              onClick={() => void toggleFavorite(item.id, !item.favorite)}
            >
              {item.favorite ? '★' : '☆'}
            </button>
            <ItemStrip
              item={item}
              pickNextEp={pickNextEp}
              rewatchBaseline={rewatchBaselineOf(item.id)}
              scheduledAir={scheduledAir}
              airstampOf={airstampOf}
              airdateOf={airdateOf}
            />
            <Link to={to} className="poster-card__title watching-title" title={item.title}>
              {item.title}
            </Link>
          </li>
        )
      })}
    </ul>
  )
}

/** The per-card info/action strip — the bit that varies by media type and state. */
function ItemStrip({
  item,
  pickNextEp,
  rewatchBaseline,
  scheduledAir,
  airstampOf,
  airdateOf,
}: {
  item: TrackedItem
  pickNextEp: (id: string) => CachedEpisode | null
  /** The show's completed-pass count when it's mid-rewatch; undefined otherwise. */
  rewatchBaseline?: number
  scheduledAir: (i: TrackedItem) => string | undefined
  airstampOf: (itemId: string, season: number, episode: number) => string | undefined
  airdateOf: (itemId: string, season: number, episode: number) => string | undefined
}) {
  if (item.mediaType === 'movie') {
    const watched = item.status === 'completed' || item.movieWatchedAt != null
    return (
      <div className="next-ep">
        <span className="next-ep__label">{item.year ?? 'Movie'}</span>
        {watched ? (
          <span className="next-ep__done" title="Watched">
            ✓
          </span>
        ) : (
          <button
            className="next-ep__check"
            title="Mark watched"
            aria-label={`Mark ${item.title} watched`}
            onClick={() => void markMovieWatched(item.id)}
          >
            ✓
          </button>
        )}
      </div>
    )
  }

  // Shows and teams: the next unwatched episode/game with a ✓ to mark it.
  const next = pickNextEp(item.id)
  if (next) {
    return (
      <NextEpCard
        item={item}
        ep={next}
        rewatchBaseline={rewatchBaseline}
        airstamp={airstampOf(item.id, next.season, next.episode)}
        airdate={airdateOf(item.id, next.season, next.episode)}
      />
    )
  }
  // No cached next episode — fall back to a known upcoming air date…
  const scheduled = scheduledAir(item)
  if (scheduled) {
    return (
      <div className="next-ep">
        <span className="next-ep__label">Next episode</span>
        <span className="next-ep__date">{formatNextAir(scheduled)}</span>
      </div>
    )
  }
  // …a finished show says so…
  if (item.mediaType === 'show' && item.status === 'completed') {
    return (
      <div className="next-ep next-ep--empty">
        <span className="next-ep__label">Completed</span>
      </div>
    )
  }
  // …a watchlist show that isn't indexed yet offers S1E1 so you can start it
  // (marking it moves the show to Watching).
  if (item.mediaType === 'show' && item.status === 'watchlist') {
    return (
      <div className="next-ep">
        <span className="next-ep__label">S1E1</span>
        <button
          className="next-ep__check"
          title="Mark watched"
          aria-label={`Mark ${item.title} S1E1 watched`}
          onClick={() => void markEpisode(item.id, 1, 1, true)}
        >
          ✓
        </button>
      </div>
    )
  }
  return (
    <div className="next-ep next-ep--empty">
      <span className="next-ep__label">Nothing scheduled</span>
    </div>
  )
}

function NextEpCard({
  item,
  ep,
  rewatchBaseline,
  airstamp,
  airdate,
}: {
  item: TrackedItem
  ep: CachedEpisode
  /** Completed-pass count when the show is mid-rewatch; the ✓ then re-watches
   *  (bumps to baseline + 1) instead of a plain mark. */
  rewatchBaseline?: number
  airstamp?: string
  /** TVmaze release date (often an earlier streaming date than TMDB's). */
  airdate?: string
}) {
  // For a sport, use ESPN's completed flag (a past-dated game ESPN never finished
  // is "unaired", not watchable); for a show, prefer the precise air time.
  const isSport = item.mediaType === 'sport'
  const sportState = isSport ? sportAirState(ep.airDate, ep.completed) : null
  const aired = isSport ? sportState === 'aired' : hasAiredByEarliest(ep.airDate, airstamp, airdate)
  // Show the earliest known date (a streaming drop can precede TMDB's linear date).
  const shownDate = isSport ? ep.airDate : earlierDate(ep.airDate, airdate) ?? ep.airDate
  const label =
    isSport
      ? ep.name || 'Next game'
      : `S${ep.season}E${ep.episode}${ep.name ? ` · ${ep.name}` : ''}`
  return (
    <div className="next-ep">
      <span className="next-ep__label" title={label}>
        {label}
      </span>
      {aired ? (
        <button
          className="next-ep__check"
          title={rewatchBaseline != null ? 'Mark rewatched' : 'Mark watched'}
          aria-label={`Mark S${ep.season}E${ep.episode} ${rewatchBaseline != null ? 'rewatched' : 'watched'}`}
          onClick={() =>
            void (rewatchBaseline != null
              ? setEpisodeWatchCount(item.id, ep.season, ep.episode, rewatchBaseline + 1)
              : markEpisode(item.id, ep.season, ep.episode, true))
          }
        >
          ✓
        </button>
      ) : sportState === 'unaired' ? (
        <span className="next-ep__date next-ep__date--unaired" title="ESPN hasn’t posted a result">
          Unaired · {ep.airDate}
        </span>
      ) : (
        <span className="next-ep__date">{formatNextAir(shownDate, airstamp)}</span>
      )}
    </div>
  )
}
