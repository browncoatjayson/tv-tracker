import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useLiveQuery } from 'dexie-react-hooks'
import { getTvmazeEpisodesByImdb } from '../api/tvmaze'
import { db } from '../data/db'
import type { CachedEpisode } from '../data/types'

const DAY = 1000 * 60 * 60 * 24

/**
 * Precise episode air times for a single show. Prefers Trakt times cached on the
 * episode rows (populated by the indexer and the Episode page — more reliable
 * for streaming shows than TVmaze), and falls back to TVmaze (matched by IMDb
 * id). Returns a lookup `(season, episode) => airstamp | undefined`.
 */
export function useShowAirstamps(
  itemId: string | undefined,
  imdbId: string | undefined,
): (season: number, episode: number) => string | undefined {
  // Preferred source: Trakt airstamps cached on the episode rows.
  const cached = useLiveQuery<CachedEpisode[]>(
    () =>
      itemId
        ? db.episodeCache.where('itemId').equals(itemId).toArray()
        : Promise.resolve([] as CachedEpisode[]),
    [itemId],
  )
  const traktMap = useMemo(() => {
    const m = new Map<string, string>()
    for (const e of cached ?? []) if (e.airstamp) m.set(`${e.season}:${e.episode}`, e.airstamp)
    return m
  }, [cached])

  // Fallback source: TVmaze (one fetch per show, persisted for a day).
  const { data } = useQuery({
    queryKey: ['tvmaze', imdbId],
    queryFn: () => getTvmazeEpisodesByImdb(imdbId as string),
    enabled: !!imdbId,
    staleTime: DAY,
  })
  const tvmazeMap = useMemo(() => {
    const m = new Map<string, string>()
    for (const e of data ?? []) if (e.airstamp) m.set(`${e.season}:${e.number}`, e.airstamp)
    return m
  }, [data])

  return (season, episode) => {
    const k = `${season}:${episode}`
    return traktMap.get(k) ?? tvmazeMap.get(k)
  }
}

/**
 * Precise episode release DATES for a single show from TVmaze (matched by IMDb id),
 * which tracks the streaming/primary release — for some shows an earlier date than
 * TMDB's linear-network air date. Plain "YYYY-MM-DD" strings (no timezone). Reuses
 * the same cached TVmaze query as {@link useShowAirstamps}, so no extra fetch.
 * Returns a lookup `(season, episode) => airdate | undefined`.
 */
export function useShowAirdates(
  imdbId: string | undefined,
): (season: number, episode: number) => string | undefined {
  const { data } = useQuery({
    queryKey: ['tvmaze', imdbId],
    queryFn: () => getTvmazeEpisodesByImdb(imdbId as string),
    enabled: !!imdbId,
    staleTime: DAY,
  })
  const map = useMemo(() => {
    const m = new Map<string, string>()
    for (const e of data ?? []) if (e.airdate) m.set(`${e.season}:${e.number}`, e.airdate)
    return m
  }, [data])
  return (season, episode) => map.get(`${season}:${episode}`)
}

/** The cached release signals for one episode: the precise airstamp (Trakt, else
 *  TVmaze) and TMDB's plain air date. Either may be absent. */
export interface CachedAirInfo {
  airstamp?: string
  /** TMDB's plain "YYYY-MM-DD" (or null). Often the *later* linear-network date,
   *  but sometimes earlier — the earliest across sources is what counts. */
  airDate?: string | null
}

/**
 * Cached release signals for many shows at once (Upcoming, notifications), keyed
 * by item. Reads only the episode cache — no network — so it just augments the
 * TVmaze times those views already fetch. Returns `(itemId, season, episode) =>
 * { airstamp, airDate }`.
 */
export function useCachedAirInfo(
  itemIds: string[],
): (itemId: string, season: number, episode: number) => CachedAirInfo {
  const key = itemIds.join(',')
  const rows = useLiveQuery<CachedEpisode[]>(
    () =>
      itemIds.length
        ? db.episodeCache.where('itemId').anyOf(itemIds).toArray()
        : Promise.resolve([] as CachedEpisode[]),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key],
  )
  const map = useMemo(() => {
    const m = new Map<string, CachedAirInfo>()
    for (const e of rows ?? [])
      m.set(`${e.itemId}:${e.season}:${e.episode}`, { airstamp: e.airstamp, airDate: e.airDate })
    return m
  }, [rows])
  return (itemId, season, episode) => map.get(`${itemId}:${season}:${episode}`) ?? {}
}

/**
 * Cached Trakt airstamps for many shows at once, keyed by item. Thin wrapper over
 * {@link useCachedAirInfo}. Returns `(itemId, season, episode) => airstamp | undefined`.
 */
export function useCachedAirstamps(
  itemIds: string[],
): (itemId: string, season: number, episode: number) => string | undefined {
  const info = useCachedAirInfo(itemIds)
  return (itemId, season, episode) => info(itemId, season, episode).airstamp
}
