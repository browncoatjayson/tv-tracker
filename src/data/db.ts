import Dexie, { type Table } from 'dexie'
import type {
  CachedEpisode,
  CustomList,
  EarnedBadge,
  EpisodeState,
  EventTombstone,
  FavoritePerson,
  FavoriteService,
  TitleMeta,
  TrackedItem,
  Tombstone,
  WatchEvent,
} from './types'
import { watchUid } from './watchEventId'

// ---------------------------------------------------------------------------
// IndexedDB (via Dexie) is our source of truth on each device.
//
// The string after each table name in `.stores()` is an *index spec*, not a
// column list — IndexedDB is schemaless, so these just declare which fields we
// can query/sort by efficiently. The first entry is the primary key.
//   'id'            -> primary key is `id`
//   '++id'          -> auto-incrementing primary key
//   '[itemId+season]' -> compound index for "episodes of a show in a season"
// Bump `.version(n)` and add a new `.stores({...})` block to change the schema.
// ---------------------------------------------------------------------------
export class TvTrackerDB extends Dexie {
  trackedItems!: Table<TrackedItem, string>
  watchEvents!: Table<WatchEvent, number>
  eventTombstones!: Table<EventTombstone, string>
  episodeStates!: Table<EpisodeState, string>
  episodeCache!: Table<CachedEpisode, string>
  tombstones!: Table<Tombstone, string>
  favoritePeople!: Table<FavoritePerson, number>
  favoriteServices!: Table<FavoriteService, string>
  badges!: Table<EarnedBadge, string>
  lists!: Table<CustomList, string>
  listTombstones!: Table<Tombstone, string>
  titleMeta!: Table<TitleMeta, string>

  constructor() {
    super('tvtracker')
    this.version(1).stores({
      trackedItems: 'id, mediaType, status, title, updatedAt',
      watchEvents: '++id, itemId, watchedAt',
      episodeStates: 'id, itemId, [itemId+season], watched',
    })
    // v2: add a disposable episode-metadata cache (names + air dates).
    this.version(2).stores({
      episodeCache: 'id, itemId, [itemId+season], airDate',
    })
    // v3: delete tombstones so removals propagate through sync (no resurrection).
    this.version(3).stores({
      tombstones: 'id, deletedAt',
    })
    // v4: starred actors (favorite people).
    this.version(4).stores({
      favoritePeople: 'id, updatedAt, removed',
    })
    // v5: favorite streaming services (synced). Migrate any that were previously
    // kept in localStorage so the preference isn't lost on upgrade.
    this.version(5)
      .stores({
        favoriteServices: 'id, updatedAt, removed',
      })
      .upgrade(async (tx) => {
        try {
          const raw = localStorage.getItem('tvtracker.favoriteServices')
          const vals: unknown = raw ? JSON.parse(raw) : []
          if (Array.isArray(vals) && vals.length) {
            const now = Date.now()
            await tx.table('favoriteServices').bulkPut(
              vals
                .filter((v): v is string => typeof v === 'string')
                .map((v) => ({ id: v, label: v, addedAt: now, updatedAt: now, removed: false })),
            )
          }
        } catch {
          // best-effort migration; ignore
        }
      })
    // v6: earned gamification badges (synced).
    this.version(6).stores({
      badges: 'id, earnedAt',
    })
    // v7: user-created Lists (own store). Kept OUT of the core backup — uploaded
    // banners would bloat routine syncs, so lists sync as their own file (wired
    // up later). Ordered by updatedAt for the Stats "Lists" row.
    this.version(7).stores({
      lists: 'id, updatedAt',
    })
    // v8: delete markers for lists, so removing a list and then syncing doesn't
    // resurrect it from another device's stale copy (mirrors `tombstones`).
    this.version(8).stores({
      listTombstones: 'id, deletedAt',
    })
    // v9: cached title metadata — movie editions + featured music, fetched from
    // Wikidata/MusicBrainz once and reused. Regenerable, but synced inside the
    // extras file so a title is queried once across all devices, not once each.
    this.version(9).stores({
      titleMeta: 'id, editionsFetchedAt, musicFetchedAt',
    })
    // v10: watch events gain a stable synced id (`uid`) + edit metadata so an
    // individual watch can be re-dated or removed and still merge cleanly across
    // devices — the log was previously immutable/append-only. `eventTombstones`
    // propagates a single watch's removal. The back-fill sets each legacy uid to its
    // content signature (the old merge key), so merging keyed on uid is identical to
    // the old behaviour for every un-edited watch.
    this.version(10)
      .stores({
        watchEvents: '++id, itemId, watchedAt, uid',
        eventTombstones: 'uid, deletedAt',
      })
      .upgrade(async (tx) => {
        const now = Date.now()
        await tx
          .table('watchEvents')
          .toCollection()
          .modify((e: WatchEvent) => {
            if (!e.uid) e.uid = watchUid(e)
            if (e.precision == null) e.precision = 'day'
            if (e.updatedAt == null) e.updatedAt = e.watchedAt ?? now
          })
      })
  }
}

export const db = new TvTrackerDB()

/** Build the stable composite key used as {@link TrackedItem.id}. */
export function itemKey(mediaType: TrackedItem['mediaType'], tmdbId: number): string {
  return `${mediaType}:${tmdbId}`
}

/** Build the per-episode key used as {@link EpisodeState.id}. */
export function episodeKey(itemId: string, season: number, episode: number): string {
  return `${itemId}:${season}:${episode}`
}
