import type { WatchEvent } from './types'

/**
 * Stable, synced identity for a watch event.
 *
 * At creation a watch's `uid` equals its content signature, so a backup merge keyed
 * on `uid` behaves exactly like the old signature-based union for every un-edited
 * watch — the migration to v10 is therefore behaviour-preserving for existing data.
 * Editing a watch keeps its `uid` but changes its date + `updatedAt`, so last-write-
 * wins can reconcile the edit across devices instead of it looking like a brand-new
 * watch (which would duplicate it). The same deterministic formula is used to
 * back-fill legacy rows on upgrade, so two devices derive identical uids and don't
 * duplicate a shared watch on the first merge after upgrading.
 */
export function watchUid(
  e: Pick<WatchEvent, 'itemId' | 'episodeId' | 'watchedAt' | 'isRewatch'>,
): string {
  return `${e.itemId}|${e.episodeId}|${e.watchedAt}|${e.isRewatch}`
}
