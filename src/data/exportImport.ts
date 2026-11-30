import { db } from './db'
import { applyExtrasPayload, buildExtrasPayload } from './extras'
import {
  getAppearanceBackup,
  getAppearanceUpdatedAt,
  restoreAppearance,
  type AppearanceBackup,
} from './prefs'
import { watchUid } from './watchEventId'
import type {
  CachedEpisode,
  CustomList,
  EarnedBadge,
  EpisodeState,
  EventTombstone,
  FavoritePerson,
  FavoriteService,
  ProfileData,
  TitleMeta,
  TrackedItem,
  Tombstone,
  WatchEvent,
} from './types'

// Every earned badge syncs in backups now — including the one-time "Welcome
// Back!", so once earned it carries across devices and signing in stays silent.
const UNSYNCED_BADGES = new Set<string>()

// ---------------------------------------------------------------------------
// JSON backup / restore. This is the always-available safety net (and the same
// shape we'll sync to Google Drive in Phase 5). Keep `version` bumped whenever
// the shape changes so future imports can migrate old files.
// ---------------------------------------------------------------------------

// v2 adds `tombstones` (delete markers). v3 adds `favoritePeople` (starred
// actors). v4 adds `favoriteServices`. v5 adds `badges` (earned achievements).
// v6 adds `episodeCache` (the TMDB episode name/date cache, so a restore has its
// index ready instead of waiting to rebuild). Older files still import — the
// newer arrays default to [] — so these bumps are backward compatible.
// v7 adds `lists` (+ `listTombstones`) and `profile` — custom lists with their
// images and the profile avatar/backdrop. These sync to Drive as their own file
// (keeping routine syncs small) and are embedded only in the full manual export.
// v8 adds `appearance` (theme/font/nav-icon prefs) so a device's look follows the
// user and survives a cache clear + Drive restore. It's a single last-write-wins
// record carried in the small core file. Older files omit it (left untouched).
export const BACKUP_VERSION = 8 as const

export interface BackupData {
  app: 'tv-tracker'
  version: number
  exportedAt: number
  trackedItems: TrackedItem[]
  watchEvents: WatchEvent[]
  episodeStates: EpisodeState[]
  /** Delete markers so removals propagate on sync (absent in v1 backups). */
  tombstones?: Tombstone[]
  /** Per-watch delete markers, so removing one watch (not the whole title)
   *  propagates on sync. Absent in backups from before per-watch editing. */
  eventTombstones?: EventTombstone[]
  /** Starred actors (absent in pre-v3 backups). */
  favoritePeople?: FavoritePerson[]
  /** Favorite streaming services (absent in pre-v4 backups). */
  favoriteServices?: FavoriteService[]
  /** Earned gamification badges (absent in pre-v5 backups). */
  badges?: EarnedBadge[]
  /** Disposable TMDB episode-name/date cache (absent in pre-v6 backups). Carried
   *  so a restored library's Upcoming/episode search works without a reindex. */
  episodeCache?: CachedEpisode[]
  /** Custom lists with their images (absent in pre-v7 backups). Synced to Drive as
   *  their own file; embedded here only in the full manual export. */
  lists?: CustomList[]
  listTombstones?: Tombstone[]
  /** Profile customization — avatar + backdrop (absent in pre-v7 backups). */
  profile?: ProfileData
  /** Cached title metadata — movie editions + music (absent in older backups). */
  titleMeta?: TitleMeta[]
  /** Appearance prefs (theme/font/nav icons), last-write-wins by its own
   *  updatedAt. Carried in the core file so settings follow the user; absent in
   *  pre-v8 backups (then local prefs are left untouched). */
  appearance?: AppearanceBackup
}

/**
 * Read the user dataset out of IndexedDB. `includeCache` controls the (large,
 * regenerable) episode cache: the JSON export includes it so a restore has its
 * index ready, but Drive sync omits it from the frequently-pushed core file and
 * syncs it separately (see driveSync) to keep uploads small.
 */
export async function buildBackup(includeCache = true): Promise<BackupData> {
  const [
    trackedItems,
    watchEvents,
    episodeStates,
    tombstones,
    eventTombstones,
    favoritePeople,
    favoriteServices,
    badges,
    episodeCache,
  ] = await Promise.all([
    db.trackedItems.toArray(),
    db.watchEvents.toArray(),
    db.episodeStates.toArray(),
    db.tombstones.toArray(),
    db.eventTombstones.toArray(),
    db.favoritePeople.toArray(),
    db.favoriteServices.toArray(),
    db.badges.toArray(),
    includeCache ? db.episodeCache.toArray() : Promise.resolve(undefined),
  ])
  // The full export also carries the "extras" (custom lists + profile images);
  // the core Drive push (includeCache=false) omits them — they sync separately.
  const extras = includeCache ? await buildExtrasPayload() : undefined
  return {
    app: 'tv-tracker',
    version: BACKUP_VERSION,
    exportedAt: Date.now(),
    trackedItems,
    watchEvents,
    episodeStates,
    tombstones,
    eventTombstones,
    favoritePeople,
    favoriteServices,
    badges: badges.filter((b) => !UNSYNCED_BADGES.has(b.id)),
    episodeCache,
    // Tiny, so it rides in the core file (synced on every change) — unlike the
    // extras, which split off to keep routine pushes small.
    appearance: getAppearanceBackup(),
    ...(extras
      ? {
          lists: extras.lists,
          listTombstones: extras.listTombstones,
          profile: extras.profile,
          titleMeta: extras.titleMeta,
        }
      : {}),
  }
}

// --- Episode cache, synced on its own (see driveSync) ------------------------
export async function episodeCacheCount(): Promise<number> {
  return db.episodeCache.count()
}
export async function readEpisodeCache(): Promise<CachedEpisode[]> {
  return db.episodeCache.toArray()
}
/** Upsert cache rows (used to seed a restored library's index from Drive). */
export async function putEpisodeCache(rows: CachedEpisode[]): Promise<void> {
  if (rows.length) await db.episodeCache.bulkPut(rows)
}

/** localStorage key recording when the user last exported a backup (for stats). */
export const LAST_EXPORT_KEY = 'tvtracker.lastExport'

/** Trigger a browser download of the current backup as a .json file. */
export async function downloadBackup(): Promise<void> {
  const data = await buildBackup()
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const date = new Date().toISOString().slice(0, 10)
  const a = document.createElement('a')
  a.href = url
  a.download = `tv-tracker-backup-${date}.json`
  a.click()
  URL.revokeObjectURL(url)
  try {
    localStorage.setItem(LAST_EXPORT_KEY, String(Date.now()))
    // Let the badge watcher re-check (the "Safekeeper" badge). A localStorage
    // write isn't observed by Dexie live queries or same-tab `storage` events.
    window.dispatchEvent(new Event('tvtracker:badgecheck'))
  } catch {
    // ignore storage errors
  }
}

/** Validate that an unknown parsed object looks like a backup we can import. */
function isBackup(value: unknown): value is BackupData {
  if (typeof value !== 'object' || value === null) return false
  const v = value as Record<string, unknown>
  return (
    v.app === 'tv-tracker' &&
    typeof v.version === 'number' &&
    Array.isArray(v.trackedItems) &&
    Array.isArray(v.watchEvents) &&
    Array.isArray(v.episodeStates)
  )
}

export type ImportMode =
  /** Wipe existing data and load the backup wholesale. */
  | 'replace'
  /** Keep existing data; add/overwrite items from the backup by id. */
  | 'merge'

/** Write a (already-parsed) backup into the local DB. */
export async function applyBackup(data: BackupData, mode: ImportMode): Promise<void> {
  const tombstones = data.tombstones ?? []
  const eventTombstones = data.eventTombstones ?? []
  const favoritePeople = data.favoritePeople ?? []
  const favoriteServices = data.favoriteServices ?? []
  const badges = data.badges ?? []
  // Only touch the episode cache when the backup actually carries one — a
  // core-only sync (Drive) must not wipe the locally-built cache.
  const episodeCache = data.episodeCache
  await db.transaction(
    'rw',
    [
      db.trackedItems,
      db.watchEvents,
      db.eventTombstones,
      db.episodeStates,
      db.tombstones,
      db.favoritePeople,
      db.favoriteServices,
      db.badges,
      db.episodeCache,
    ],
    async () => {
      if (mode === 'replace') {
        const clears = [
          db.trackedItems.clear(),
          db.watchEvents.clear(),
          db.eventTombstones.clear(),
          db.episodeStates.clear(),
          db.tombstones.clear(),
          db.favoritePeople.clear(),
          db.favoriteServices.clear(),
          db.badges.clear(),
        ]
        if (episodeCache !== undefined) clears.push(db.episodeCache.clear())
        await Promise.all(clears)
      }
      // `bulkPut` upserts by primary key — safe for both modes.
      await db.trackedItems.bulkPut(data.trackedItems)
      await db.episodeStates.bulkPut(data.episodeStates)
      await db.favoritePeople.bulkPut(favoritePeople)
      await db.favoriteServices.bulkPut(favoriteServices)
      await db.badges.bulkPut(badges)
      if (episodeCache !== undefined) await db.episodeCache.bulkPut(episodeCache)
      // Watch events use auto-increment ids; drop them so the local log assigns
      // fresh ones. The stable `uid` is what dedups/merges them, not the local id.
      const events =
        mode === 'merge' ? data.watchEvents.map(({ id: _id, ...rest }) => rest) : data.watchEvents
      await db.watchEvents.bulkPut(events)
      await db.tombstones.bulkPut(tombstones)
      await db.eventTombstones.bulkPut(eventTombstones)

      // Apply item deletions: a tombstone at/after an item's last update removes it
      // and its history. (On a sync-replace the merged data already excludes these,
      // so this just makes file-merge imports honor deletions too.)
      for (const t of tombstones) {
        const it = await db.trackedItems.get(t.id)
        if (it && (it.updatedAt ?? 0) <= t.deletedAt) {
          await db.trackedItems.delete(t.id)
          await db.watchEvents.where('itemId').equals(t.id).delete()
          await db.episodeStates.where('itemId').equals(t.id).delete()
          await db.episodeCache.where('itemId').equals(t.id).delete()
        }
      }
      // Apply per-watch deletions: drop any local watch the backup marks deleted,
      // unless it was re-dated after the deletion (then the newer edit wins).
      for (const t of eventTombstones) {
        const evs = await db.watchEvents.where('uid').equals(t.uid).toArray()
        for (const ev of evs) {
          if (ev.id != null && (ev.updatedAt ?? ev.watchedAt ?? 0) <= t.deletedAt) {
            await db.watchEvents.delete(ev.id)
          }
        }
      }
    },
  )

  // Appearance prefs (localStorage, not Dexie). On a replace/sync-apply the merged
  // record is written as-is (mergeBackups already picked the winner); on a manual
  // merge import, only a newer record overrides the local one. Absent = leave the
  // local look untouched (so an old backup / core-only file never resets it).
  if (data.appearance) {
    if (mode === 'replace' || (data.appearance.updatedAt ?? 0) > getAppearanceUpdatedAt()) {
      restoreAppearance(data.appearance)
    }
  }

  // Custom lists + profile ride along only in the full (manual) backup; a
  // core-only sync file won't carry them, so apply them only when present.
  if (data.lists !== undefined) {
    await applyExtrasPayload(
      {
        lists: data.lists,
        listTombstones: data.listTombstones ?? [],
        profile: data.profile ?? { updatedAt: 0 },
        titleMeta: data.titleMeta ?? [],
      },
      mode,
    )
  }
}

/** Parse and import a backup file's text. Returns counts for a confirmation message. */
export async function importBackup(
  json: string,
  mode: ImportMode,
): Promise<{ items: number; events: number; episodes: number; lists: number }> {
  const parsed: unknown = JSON.parse(json)
  if (!isBackup(parsed)) {
    throw new Error('This file is not a valid TV Tracker backup.')
  }
  if (parsed.version > BACKUP_VERSION) {
    throw new Error('This backup was made by a newer version of the app.')
  }

  await applyBackup(parsed, mode)

  return {
    items: parsed.trackedItems.length,
    events: parsed.watchEvents.length,
    episodes: parsed.episodeStates.length,
    lists: parsed.lists?.length ?? 0,
  }
}

// --- Merge (for cross-device sync, Phase 5) ----------------------------------


/**
 * Merge two backups into one, with no data loss:
 *  - trackedItems & episodeStates: last-write-wins by `updatedAt` (keyed by id).
 *  - watchEvents: union by content signature (append-only; duplicates collapsed).
 *  - tombstones: an item deleted at/after its last update is dropped (and its
 *    episodes/events pruned); a later re-add (newer updatedAt) wins and clears
 *    the tombstone. This stops a removed title being resurrected from the other
 *    device's stale copy.
 * The result is deterministic regardless of argument order, so both devices
 * converge on the same dataset.
 */
export function mergeBackups(a: BackupData, b: BackupData): BackupData {
  // Latest deletion time per id across both sides.
  const tombstones = new Map<string, number>()
  for (const t of [...(a.tombstones ?? []), ...(b.tombstones ?? [])]) {
    const prev = tombstones.get(t.id)
    if (prev === undefined || t.deletedAt > prev) tombstones.set(t.id, t.deletedAt)
  }

  // User-authored fields follow last-write-wins by updatedAt (ties → the copy
  // iterated last, i.e. the remote). The TMDB-derived cache fields are filled in
  // from whichever side has them, so a sync never drops re-derivable metadata —
  // otherwise a title that lost the race looks un-indexed and gets re-flagged.
  // (Indexing deliberately doesn't bump updatedAt, so the indexed copy often
  // isn't the winner.)
  const items = new Map<string, TrackedItem>()
  for (const it of [...a.trackedItems, ...b.trackedItems]) {
    const prev = items.get(it.id)
    if (!prev) {
      items.set(it.id, it)
      continue
    }
    const winner = (it.updatedAt ?? 0) >= (prev.updatedAt ?? 0) ? it : prev
    const loser = winner === it ? prev : it
    items.set(it.id, {
      ...winner,
      imdbId: winner.imdbId ?? loser.imdbId,
      genres: winner.genres ?? loser.genres,
      providers: winner.providers ?? loser.providers,
      cast: winner.cast ?? loser.cast,
      ended: winner.ended ?? loser.ended,
      runtime: winner.runtime ?? loser.runtime,
      episodeCount: winner.episodeCount ?? loser.episodeCount,
      tmdbRating: winner.tmdbRating ?? loser.tmdbRating,
      lastAirDate: winner.lastAirDate ?? loser.lastAirDate,
      nextAirDate: winner.nextAirDate ?? loser.nextAirDate,
    })
  }

  // Drop items whose newest state predates (or equals) a deletion; keep an item
  // that was re-added after the delete, and clear that now-stale tombstone.
  for (const [id, it] of [...items]) {
    const del = tombstones.get(id)
    if (del === undefined) continue
    if ((it.updatedAt ?? 0) > del) tombstones.delete(id)
    else items.delete(id)
  }
  const isDeleted = (id: string) => !items.has(id) && tombstones.has(id)

  const episodes = new Map<string, EpisodeState>()
  for (const ep of [...a.episodeStates, ...b.episodeStates]) {
    if (isDeleted(ep.itemId)) continue
    const prev = episodes.get(ep.id)
    const ts = (e: EpisodeState) => e.updatedAt ?? e.watchedAt ?? 0
    if (!prev || ts(ep) >= ts(prev)) episodes.set(ep.id, ep)
  }

  // Per-watch delete markers: union by uid, newest deletion wins.
  const eventTombstones = new Map<string, number>()
  for (const t of [...(a.eventTombstones ?? []), ...(b.eventTombstones ?? [])]) {
    const prev = eventTombstones.get(t.uid)
    if (prev === undefined || t.deletedAt > prev) eventTombstones.set(t.uid, t.deletedAt)
  }

  // Watch events: last-write-wins by updatedAt, keyed by the stable `uid`. A uid
  // equals the old content signature for an un-edited watch, so this reproduces the
  // previous signature-union for them; an edited watch keeps its uid, so the later
  // edit wins instead of duplicating. Legacy backups without uid fall back to the
  // signature (identical value).
  const eventTs = (e: WatchEvent) => e.updatedAt ?? e.watchedAt ?? 0
  const events = new Map<string, WatchEvent>()
  for (const ev of [...a.watchEvents, ...b.watchEvents]) {
    if (isDeleted(ev.itemId)) continue
    const uid = ev.uid ?? watchUid(ev)
    const { id: _id, ...rest } = ev
    const prev = events.get(uid)
    if (!prev || eventTs(ev) >= eventTs(prev)) events.set(uid, { ...rest, uid })
  }
  // Honor per-watch deletions: drop a watch unless it was re-dated after the delete
  // (then the tombstone is stale and cleared, mirroring the item tombstone logic).
  for (const [uid, ev] of [...events]) {
    const del = eventTombstones.get(uid)
    if (del === undefined) continue
    if (eventTs(ev) > del) eventTombstones.delete(uid)
    else events.delete(uid)
  }

  // Starred actors: last-write-wins by updatedAt, keyed by person id. A soft-
  // deleted (removed) record carries across so an un-favorite propagates.
  const people = new Map<number, FavoritePerson>()
  for (const p of [...(a.favoritePeople ?? []), ...(b.favoritePeople ?? [])]) {
    const prev = people.get(p.id)
    if (!prev || (p.updatedAt ?? 0) >= (prev.updatedAt ?? 0)) people.set(p.id, p)
  }

  // Favorite services: same last-write-wins by updatedAt, keyed by service id.
  const services = new Map<string, FavoriteService>()
  for (const s of [...(a.favoriteServices ?? []), ...(b.favoriteServices ?? [])]) {
    const prev = services.get(s.id)
    if (!prev || (s.updatedAt ?? 0) >= (prev.updatedAt ?? 0)) services.set(s.id, s)
  }

  // Badges: union by id, keeping the earliest earnedAt (append-only; a badge is
  // never un-earned, so there's nothing to delete — just converge on when it
  // was first achieved across devices).
  const badges = new Map<string, EarnedBadge>()
  for (const bd of [...(a.badges ?? []), ...(b.badges ?? [])]) {
    if (UNSYNCED_BADGES.has(bd.id)) continue
    const prev = badges.get(bd.id)
    if (!prev || bd.earnedAt < prev.earnedAt) badges.set(bd.id, bd)
  }

  // Episode cache: disposable TMDB data, keyed by id. Union across both sides,
  // dropping rows for deleted items. When NEITHER side carries a cache (a
  // core-only sync), keep it undefined so applyBackup leaves the local cache be.
  const hasCache = a.episodeCache !== undefined || b.episodeCache !== undefined
  const episodeCache = new Map<string, CachedEpisode>()
  for (const ep of [...(a.episodeCache ?? []), ...(b.episodeCache ?? [])]) {
    if (isDeleted(ep.itemId)) continue
    episodeCache.set(ep.id, ep)
  }

  // Appearance: whole-record last-write-wins by updatedAt (ties → b, the remote,
  // matching the convention above). Undefined when neither side carries it.
  const appearance =
    a.appearance && b.appearance
      ? (b.appearance.updatedAt ?? 0) >= (a.appearance.updatedAt ?? 0)
        ? b.appearance
        : a.appearance
      : (b.appearance ?? a.appearance)

  return {
    app: 'tv-tracker',
    version: BACKUP_VERSION,
    exportedAt: Date.now(),
    trackedItems: [...items.values()],
    episodeStates: [...episodes.values()],
    watchEvents: [...events.values()],
    tombstones: [...tombstones.entries()].map(([id, deletedAt]) => ({ id, deletedAt })),
    eventTombstones: [...eventTombstones.entries()].map(([uid, deletedAt]) => ({ uid, deletedAt })),
    favoritePeople: [...people.values()],
    favoriteServices: [...services.values()],
    badges: [...badges.values()],
    episodeCache: hasCache ? [...episodeCache.values()] : undefined,
    appearance,
  }
}
