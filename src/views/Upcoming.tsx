import { useEffect, useRef, useState } from 'react'
import { useQueries } from '@tanstack/react-query'
import { useLiveQuery } from 'dexie-react-hooks'
import { Link } from 'react-router-dom'
import { db } from '../data/db'
import {
  castNames,
  genreNames,
  getMovieDetails,
  imageUrl,
  isEndedStatus,
  runtimeOf,
  watchNames,
  whereToWatch,
  type TmdbEpisodePointer,
} from '../api/tmdb'
import { formatAirTime, getTvmazeEpisodesByImdb } from '../api/tvmaze'
import { earlierDate, hasAiredByEarliest, hasAiredByTime } from '../utils/airTime'
import { localDateValue, todayLocal } from '../utils/watchedDate'
import { useCachedAirstamps } from '../hooks/useShowAirstamps'
import { leagueByKey } from '../api/espn'
import { getTvDetailsCached } from '../data/episodeCache'
import { matchesFilter, parseQuery } from '../utils/filter'
import { usePersistentFilter } from '../hooks/usePersistentFilter'
import { markMovieWatched, setItemMeta } from '../data/library'
import { markGameWithCatchUp } from '../data/sports'
import { markWatchedWithCatchUp } from '../utils/watchActions'
import { useTrackedItems } from '../hooks/useTrackedItems'
import type { MediaType, TrackedItem } from '../data/types'
import FilterBar from '../components/FilterBar'
import UpcomingCalendar from '../components/UpcomingCalendar'
import DatePickButton from '../components/DatePickButton'

interface FeedEntry {
  itemId: string
  title: string
  mediaType: MediaType
  date: string // YYYY-MM-DD
  detail: string
  posterPath?: string
  /** Full logo URL for sports (used instead of a TMDB poster path). */
  logoUrl?: string
  /** Sports team name (for the team: filter). */
  team?: string
  /** Network / streaming service(s), e.g. "CBS / Paramount+". */
  where?: string
  /** Local air time (from TVmaze), e.g. "9:00 PM". */
  time?: string
  /** Precise start instant (ms epoch) when known — used to order same-day entries
   *  by time. Undefined for date-only entries (e.g. a movie release). */
  at?: number
  /** For genre/service/actor/status/length filtering. */
  genres?: string[]
  providers?: string[]
  cast?: string[]
  ended?: boolean
  runtime?: number
  /** True for recently-aired/released entries, false for still-upcoming ones. */
  aired: boolean
  // Present on aired entries, so the inline "mark watched" control knows what to log.
  season?: number
  episode?: number
}

const HOUR = 1000 * 60 * 60
const AIRED_WINDOW_DAYS = 30

const BUCKET_ORDER = ['This week', 'Next week', 'This month', 'Later'] as const
type Bucket = (typeof BUCKET_ORDER)[number]

function bucketFor(date: string): Bucket {
  const now = new Date()
  now.setHours(0, 0, 0, 0)
  const then = new Date(`${date}T00:00:00`)
  const days = Math.round((then.getTime() - now.getTime()) / 86400000)
  if (days <= 7) return 'This week'
  if (days <= 14) return 'Next week'
  if (days <= 31) return 'This month'
  return 'Later'
}

function formatDate(date: string): string {
  const d = new Date(`${date}T00:00:00`)
  const opts: Intl.DateTimeFormatOptions = { weekday: 'short', month: 'short', day: 'numeric' }
  if (d.getFullYear() !== new Date().getFullYear()) opts.year = 'numeric'
  return d.toLocaleDateString(undefined, opts)
}

export default function Upcoming() {
  const items = useTrackedItems()
  const episodeStates = useLiveQuery(() => db.episodeStates.toArray())
  const watchEvents = useLiveQuery(() => db.watchEvents.toArray())
  // Cached sport games (populated when a team's season is viewed) for the feed.
  const sportGames = useLiveQuery(() =>
    db.episodeCache.filter((e) => e.itemId.startsWith('sport:')).toArray(),
  )

  // Everything except "dropped" — a revived "completed" show still surfaces here.
  const [view, setView] = useState<'list' | 'calendar'>(() => {
    try {
      return localStorage.getItem('tvtracker.upcomingView') === 'calendar' ? 'calendar' : 'list'
    } catch {
      return 'list'
    }
  })
  useEffect(() => {
    try {
      localStorage.setItem('tvtracker.upcomingView', view)
    } catch {
      // ignore
    }
  }, [view])
  const [query, setQuery] = usePersistentFilter('tvtracker.filter.upcoming')
  // Calendar month anchor, lifted here so the month nav can share the controls row.
  const [calAnchor, setCalAnchor] = useState(() => {
    const t = new Date()
    return new Date(t.getFullYear(), t.getMonth(), 1)
  })

  const tracked = (items ?? []).filter((i) => i.status !== 'dropped')
  const shows = tracked.filter((i) => i.mediaType === 'show')
  const movies = tracked.filter((i) => i.mediaType === 'movie')

  const today = todayLocal()
  const windowStart = localDateValue(Date.now() - AIRED_WINDOW_DAYS * 86400000)
  const inAiredWindow = (date: string) => date >= windowStart && date <= today

  // Gate the per-item detail fan-out to titles that can actually contribute a feed
  // entry — but only for MOVIES. A movie released long ago with no future date can
  // never sprout new episodes, so skipping its detail changes no output here and
  // just trims the fan-out (this was ~1,000 `['movie']` queries on this page).
  //
  // Shows are deliberately NOT gated. A "completed" show can be revived — cancelled,
  // then renewed a season later — and TMDB only reveals that through the series
  // detail itself (status flips to "Returning Series", next_episode_to_air fills in).
  // If we skipped settled shows we'd never re-fetch them, so we'd never learn about
  // the renewal and they'd be stuck out of Upcoming permanently. Fetching every
  // non-dropped show (staleTime 1h) and writing the dates back is exactly what makes
  // a revival resurface on the next visit — so we keep doing it.
  const movieNeedsDetails = (i: TrackedItem): boolean =>
    !!i.nextAirDate ||
    (i.lastAirDate != null && i.lastAirDate >= windowStart) ||
    (i.lastAirDate == null && i.nextAirDate == null)
  const showsToFetch = shows
  const moviesToFetch = movies.filter(movieNeedsDetails)

  const showResults = useQueries({
    queries: showsToFetch.map((s) => ({
      queryKey: ['tv', s.tmdbId],
      queryFn: () => getTvDetailsCached(s.id, s.tmdbId),
      staleTime: HOUR,
    })),
  })
  const movieResults = useQueries({
    queries: moviesToFetch.map((m) => ({
      queryKey: ['movie', m.tmdbId],
      queryFn: () => getMovieDetails(m.tmdbId),
      staleTime: HOUR,
    })),
  })

  // Air times from TVmaze (TMDB has none) — matched by IMDb id, keyed by episode.
  // Only the shows we're actually surfacing need them.
  const tvShows = showsToFetch.filter((s) => s.imdbId)
  const tvmazeResults = useQueries({
    queries: tvShows.map((s) => ({
      queryKey: ['tvmaze', s.imdbId],
      queryFn: () => getTvmazeEpisodesByImdb(s.imdbId as string),
      staleTime: 1000 * 60 * 60 * 24,
    })),
  })
  const airstampByImdb = new Map<string, Map<string, string>>()
  // TVmaze release DATES (the streaming/primary date, often earlier than TMDB's).
  const airdateByImdb = new Map<string, Map<string, string>>()
  tvShows.forEach((s, i) => {
    const eps = tvmazeResults[i]?.data
    if (!eps) return
    const m = new Map<string, string>()
    const dm = new Map<string, string>()
    for (const e of eps) {
      if (e.airstamp) m.set(`${e.season}x${e.number}`, e.airstamp)
      if (e.airdate) dm.set(`${e.season}x${e.number}`, e.airdate)
    }
    airstampByImdb.set(s.imdbId as string, m)
    airdateByImdb.set(s.imdbId as string, dm)
  })
  // Prefer precise Trakt times cached on the episode rows over TVmaze.
  const cachedStamp = useCachedAirstamps(showsToFetch.map((s) => s.id))
  // Raw precise airstamp (Trakt-cached, else TVmaze) for an episode, if known.
  const airStamp = (
    itemId: string,
    imdbId: string | undefined,
    season: number,
    episode: number,
  ): string | undefined =>
    cachedStamp(itemId, season, episode) ??
    (imdbId ? airstampByImdb.get(imdbId)?.get(`${season}x${episode}`) : undefined)
  // TVmaze's release date for an episode, if known (used to show the earliest date).
  const tvDate = (imdbId: string | undefined, season: number, episode: number): string | undefined =>
    imdbId ? airdateByImdb.get(imdbId)?.get(`${season}x${episode}`) : undefined

  // Watched lookups. Skipped episodes are also "seen" — they drop out of the feed.
  const seenEpisodes = new Set(
    (episodeStates ?? [])
      .filter((s) => s.watched || s.skipped)
      .map((s) => `${s.itemId}:${s.season}:${s.episode}`),
  )
  const watchedMovies = new Set(
    (watchEvents ?? []).filter((e) => e.episodeId === null).map((e) => e.itemId),
  )

  const upcoming: FeedEntry[] = []
  const aired: FeedEntry[] = []

  showsToFetch.forEach((s, i) => {
    const details = showResults[i]?.data
    if (!details) return
    const where = whereToWatch(details)
    const genres = genreNames(details)
    const providers = watchNames(details)
    const cast = castNames(details)
    const ended = isEndedStatus(details.status)
    const runtime = runtimeOf(details)
    // Add a recently-aired, unwatched episode to the feed (deduped per episode).
    const airedKeys = new Set<string>()
    const pushAired = (ep: TmdbEpisodePointer | null | undefined) => {
      if (!ep?.air_date) return
      // Window-test the EARLIEST known date (TVmaze streaming can precede TMDB), so
      // a title whose earlier date has passed is markable even if TMDB's hasn't.
      const earliest = earlierDate(ep.air_date, tvDate(s.imdbId, ep.season_number, ep.episode_number)) ?? ep.air_date
      if (!inAiredWindow(earliest)) return
      const key = `${ep.season_number}:${ep.episode_number}`
      if (airedKeys.has(key) || seenEpisodes.has(`${s.id}:${key}`)) return
      airedKeys.add(key)
      const stamp = airStamp(s.id, s.imdbId, ep.season_number, ep.episode_number)
      aired.push({
        itemId: s.id,
        title: s.title,
        mediaType: 'show',
        date: earliest,
        detail: `S${ep.season_number}E${ep.episode_number}${ep.name ? ` · ${ep.name}` : ''}`,
        posterPath: s.posterPath,
        where,
        genres,
        providers,
        cast,
        ended,
        runtime,
        time: formatAirTime(stamp),
        at: stamp ? Date.parse(stamp) : undefined,
        aired: true,
        season: ep.season_number,
        episode: ep.episode_number,
      })
    }

    const next = details.next_episode_to_air
    // Prefer the precise air time: an episode airing later today is still upcoming
    // until its airstamp passes, not from midnight. Falls back to the local-date
    // compare when no airstamp is cached.
    const nextStamp = next
      ? airStamp(s.id, s.imdbId, next.season_number ?? 0, next.episode_number ?? 0)
      : undefined
    const nextTv = next
      ? tvDate(s.imdbId, next.season_number ?? 0, next.episode_number ?? 0)
      : undefined
    // Upcoming only until the EARLIEST known release passes; once the earlier
    // (e.g. TVmaze streaming) date is out, it drops to the markable "aired" feed.
    const nextIsUpcoming = !!next?.air_date && !hasAiredByEarliest(next.air_date, nextStamp, nextTv)
    if (next?.air_date && nextIsUpcoming) {
      upcoming.push({
        itemId: s.id,
        title: s.title,
        mediaType: 'show',
        date: earlierDate(next.air_date, tvDate(s.imdbId, next.season_number ?? 0, next.episode_number ?? 0)) ?? next.air_date,
        detail: `S${next.season_number}E${next.episode_number}${next.name ? ` · ${next.name}` : ''}`,
        posterPath: s.posterPath,
        where,
        genres,
        providers,
        cast,
        ended,
        runtime,
        time: formatAirTime(nextStamp),
        at: nextStamp ? Date.parse(nextStamp) : undefined,
        aired: false,
      })
    } else {
      // TMDB often lags flipping a just-aired episode from "next" to "last", so a
      // "next" with a past date is actually recently aired — don't drop it.
      pushAired(next)
    }
    pushAired(details.last_episode_to_air)
  })

  moviesToFetch.forEach((m, i) => {
    const md = movieResults[i]?.data
    const release = md?.release_date
    if (!release || !md) return
    const where = whereToWatch(md)
    const genres = genreNames(md)
    const providers = watchNames(md)
    const cast = castNames(md)
    const runtime = runtimeOf(md)
    if (release >= today) {
      upcoming.push({
        itemId: m.id,
        title: m.title,
        mediaType: 'movie',
        date: release,
        detail: 'Release',
        posterPath: m.posterPath,
        where,
        genres,
        providers,
        cast,
        runtime,
        aired: false,
      })
    } else if (inAiredWindow(release) && !watchedMovies.has(m.id)) {
      aired.push({
        itemId: m.id,
        title: m.title,
        mediaType: 'movie',
        date: release,
        detail: 'Released',
        posterPath: m.posterPath,
        where,
        genres,
        providers,
        cast,
        runtime,
        aired: true,
      })
    }
  })

  // Sports: games come from the local cache (no TMDB). A game is markable once
  // its date has passed; we never auto catch-up (you might've missed one).
  const sportById = new Map(tracked.filter((i) => i.mediaType === 'sport').map((i) => [i.id, i]))
  for (const g of sportGames ?? []) {
    if (!g.airDate) continue
    const item = sportById.get(g.itemId)
    if (!item) continue
    const league = leagueByKey(item.sport?.league)
    const base = {
      itemId: item.id,
      title: item.title,
      mediaType: 'sport' as const,
      date: g.airDate,
      detail: g.name,
      logoUrl: item.sport?.logo,
      team: item.sport?.teamName,
      where: league?.label,
      // ESPN's kickoff time, cached as the precise airstamp (same field shows use).
      time: formatAirTime(g.airstamp),
      at: g.airstamp ? Date.parse(g.airstamp) : undefined,
      season: g.season,
      episode: g.episode,
    }
    // Prefer the precise kickoff time: a game that has already started today
    // belongs in "recently aired", not still-upcoming. Falls back to the local
    // date compare when no airstamp is cached (older rows).
    if (!hasAiredByTime(g.airDate, g.airstamp)) {
      upcoming.push({ ...base, aired: false })
    } else if (
      inAiredWindow(g.airDate) &&
      !seenEpisodes.has(`${item.id}:${g.season}:${g.episode}`)
    ) {
      aired.push({ ...base, aired: true })
    }
  }

  // Order by day, then by the precise start time within a day (so a Sunday's games
  // and episodes read 2:00 → 5:30 → 7:00 → 9:00). Entries with no known time (e.g.
  // a movie release) fall back to the day's start, sorting ahead of timed ones.
  const startOf = (e: FeedEntry) => e.at ?? Date.parse(`${e.date}T00:00:00`)
  const byDateTime = (a: FeedEntry, b: FeedEntry) =>
    a.date.localeCompare(b.date) || startOf(a) - startOf(b)
  upcoming.sort(byDateTime)
  aired.sort(byDateTime) // oldest first, newest nearest "This week"

  // Filter, scoped to this list. Supports name / episode name plus genre:/service:.
  // Our list isn't date-capped, so a match shows however far out it is.
  const parsed = parseQuery(query)
  const matches = (e: FeedEntry) =>
    matchesFilter(
      {
        title: e.title,
        extraText: e.detail,
        genres: e.genres,
        providers: e.providers,
        cast: e.cast,
        mediaType: e.mediaType,
        ended: e.ended,
        aired: e.aired,
        runtime: e.runtime,
        team: e.team,
      },
      parsed,
    )
  const airedF = aired.filter(matches)
  const upcomingF = upcoming.filter(matches)

  const upcomingBuckets = BUCKET_ORDER.map((bucket) => ({
    bucket,
    group: upcomingF.filter((e) => bucketFor(e.date) === bucket),
  })).filter((b) => b.group.length > 0)

  const dataReady =
    items !== undefined &&
    episodeStates !== undefined &&
    watchEvents !== undefined &&
    !showResults.some((r) => r.isLoading) &&
    !movieResults.some((r) => r.isLoading)

  // Persist each title's next/last air dates back onto the tracked item. Upcoming
  // fetches live details for the active titles, so a visit here keeps the Library
  // "last episode" sort and Released filter accurate (and fresh as episodes air)
  // without a manual reindex. Only the fetched (active) set is iterated — the titles
  // we skip are settled, so their stored dates don't change. Signature deps mean we
  // only write when the fetched dates actually change.
  const showDateSig = showsToFetch
    .map((s, i) => {
      const d = showResults[i]?.data
      return `${s.id}|${d?.last_episode_to_air?.air_date ?? ''}|${d?.next_episode_to_air?.air_date ?? ''}`
    })
    .join(',')
  const movieDateSig = moviesToFetch
    .map((m, i) => `${m.id}|${movieResults[i]?.data?.release_date ?? ''}`)
    .join(',')
  useEffect(() => {
    const todayStr = todayLocal()
    showsToFetch.forEach((s, i) => {
      const d = showResults[i]?.data
      if (!d) return
      const last = d.last_episode_to_air?.air_date ?? undefined
      const next = d.next_episode_to_air?.air_date ?? undefined
      if (last !== s.lastAirDate || next !== s.nextAirDate) {
        void setItemMeta(s.id, { lastAirDate: last, nextAirDate: next })
      }
    })
    moviesToFetch.forEach((m, i) => {
      const rel = movieResults[i]?.data?.release_date
      if (!rel) return
      const last = rel <= todayStr ? rel : undefined
      const next = rel > todayStr ? rel : undefined
      if (last !== m.lastAirDate || next !== m.nextAirDate) {
        void setItemMeta(m.id, { lastAirDate: last, nextAirDate: next })
      }
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showDateSig, movieDateSig])

  // On first load, if there's a "Recently aired" section above, scroll so the
  // first upcoming group sits at the top — Recently aired is then a scroll up.
  const firstUpcomingRef = useRef<HTMLElement>(null)
  const didScroll = useRef(false)
  useEffect(() => {
    if (didScroll.current || !dataReady || query) return
    if (airedF.length > 0 && upcomingBuckets.length > 0 && firstUpcomingRef.current) {
      didScroll.current = true
      firstUpcomingRef.current.scrollIntoView({ block: 'start' })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataReady])

  function markAiredWatched(e: FeedEntry) {
    if (e.mediaType === 'show' && e.season != null && e.episode != null) {
      void markWatchedWithCatchUp(e.itemId, e.season, e.episode)
    } else if (e.mediaType === 'sport' && e.season != null && e.episode != null) {
      void markGameWithCatchUp(e.itemId, e.season, e.episode)
    } else {
      void markMovieWatched(e.itemId)
    }
  }

  if (items !== undefined && tracked.length === 0) {
    return (
      <div className="empty-state">
        <p className="empty-state__emoji">🗓️</p>
        <h2>Nothing tracked yet</h2>
        <p className="muted">
          Add shows and movies from <Link to="/search">Search</Link> to see what’s coming up.
        </p>
      </div>
    )
  }

  const seg = (
    <div className="seg" role="tablist" aria-label="Upcoming view">
      <button
        className={`seg__btn${view === 'list' ? ' seg__btn--on' : ''}`}
        onClick={() => setView('list')}
        aria-label="List view"
        aria-pressed={view === 'list'}
        title="List"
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
          <path d="M3 5l1.5 1.5L7 4" />
          <path d="M3 12l1.5 1.5L7 11" />
          <path d="M3 19l1.5 1.5L7 18" />
          <path d="M11 5h10" />
          <path d="M11 12h10" />
          <path d="M11 19h10" />
        </svg>
      </button>
      <button
        className={`seg__btn${view === 'calendar' ? ' seg__btn--on' : ''}`}
        onClick={() => setView('calendar')}
        aria-label="Calendar view"
        aria-pressed={view === 'calendar'}
        title="Calendar"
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
          <rect x="3" y="4" width="18" height="18" rx="2" />
          <path d="M16 2v4" />
          <path d="M8 2v4" />
          <path d="M3 10h18" />
        </svg>
      </button>
    </div>
  )
  const calYear = calAnchor.getFullYear()
  const calMonth = calAnchor.getMonth()
  const calMonthLabel = calAnchor.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
  const calShift = (delta: number) => setCalAnchor(new Date(calYear, calMonth + delta, 1))
  const calAnchorStr = `${calYear}-${String(calMonth + 1).padStart(2, '0')}-01`
  const calPick = (v: string) => {
    const [y, m] = v.split('-').map(Number)
    setCalAnchor(new Date(y, m - 1, 1))
  }
  const calendarNav = (
    <div className="calendar__nav">
      <button
        className="btn btn--small btn--ghost"
        onClick={() => calShift(-1)}
        aria-label="Previous month"
      >
        ‹
      </button>
      <span className="calendar__month">{calMonthLabel}</span>
      <button
        className="btn btn--small btn--ghost"
        onClick={() => calShift(1)}
        aria-label="Next month"
      >
        ›
      </button>
      <DatePickButton value={calAnchorStr} onPick={calPick} title="Jump to a month" />
    </div>
  )
  const controls =
    view === 'list' ? (
      <FilterBar value={query} onChange={setQuery} placeholder="Search for a title">
        {seg}
      </FilterBar>
    ) : (
      <div className="upcoming__controls upcoming__controls--cal">
        {calendarNav}
        {seg}
      </div>
    )

  return (
    <div className="upcoming">
      {controls}

      {view === 'calendar' ? (
        <UpcomingCalendar anchor={calAnchor} />
      ) : !dataReady && upcoming.length === 0 && aired.length === 0 ? (
        <p className="muted">Checking for upcoming releases…</p>
      ) : upcoming.length === 0 && aired.length === 0 ? (
        <div className="empty-state">
          <p className="empty-state__emoji">✅</p>
          <h2>All caught up</h2>
          <p className="muted">No upcoming or recently aired titles to show.</p>
        </div>
      ) : airedF.length === 0 && upcomingBuckets.length === 0 ? (
        <p className="muted">No upcoming matches for “{query}”.</p>
      ) : (
        <>
          {airedF.length > 0 && (
            <section className="upcoming-aired">
              <h2 className="section-title">Recently aired</h2>
              <ul className="result-list">
                {airedF.map((e) => (
                  <li key={`aired:${e.itemId}:${e.date}`} className="result-row">
                    <Link to={`/item/${encodeURIComponent(e.itemId)}`} className="result-row__link">
                      <FeedPoster entry={e} />
                      <div className="result-row__info">
                        <span className="result-row__title">{e.title}</span>
                        <span className="muted upcoming__detail">{e.detail}</span>
                        {e.where && <span className="muted upcoming__where">{e.where}</span>}
                      </div>
                      <div className="upcoming__when">
                        <span className="upcoming__date">{formatDate(e.date)}</span>
                        {e.time && <span className="muted upcoming__time">{e.time}</span>}
                      </div>
                    </Link>
                    <button className="btn btn--small" title="Mark watched" onClick={() => markAiredWatched(e)}>
                      ✓
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {upcomingBuckets.map((b, idx) => (
            <section
              key={b.bucket}
              ref={idx === 0 ? firstUpcomingRef : undefined}
              className="upcoming-section"
            >
              <h2 className="section-title">{b.bucket}</h2>
              <ul className="result-list">
                {b.group.map((e) => (
                  <li key={`up:${e.itemId}:${e.date}`} className="result-row">
                    <Link to={`/item/${encodeURIComponent(e.itemId)}`} className="result-row__link">
                      <FeedPoster entry={e} />
                      <div className="result-row__info">
                        <span className="result-row__title">{e.title}</span>
                        <span className="muted upcoming__detail">{e.detail}</span>
                        {e.where && <span className="muted upcoming__where">{e.where}</span>}
                      </div>
                      <div className="upcoming__when">
                        <span className="upcoming__date">{formatDate(e.date)}</span>
                        {e.time && <span className="muted upcoming__time">{e.time}</span>}
                      </div>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </>
      )}
    </div>
  )
}

function FeedPoster({ entry }: { entry: FeedEntry }) {
  const poster = entry.logoUrl ?? imageUrl(entry.posterPath, 'w92')
  const isSport = entry.mediaType === 'sport'
  return poster ? (
    <img
      className={`result-row__poster${isSport ? ' result-row__poster--logo' : ''}`}
      src={poster}
      alt=""
      loading="lazy"
    />
  ) : (
    <div className="result-row__poster result-row__poster--placeholder">
      {entry.mediaType === 'movie' ? '🎬' : isSport ? '🏅' : '📺'}
    </div>
  )
}
