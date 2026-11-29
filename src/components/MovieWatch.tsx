import { useEffect } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../data/db'
import {
  clearMovieWatched,
  markMovieWatched,
  reconcileMovieWatches,
  removeWatch,
  setMovieWatchedDate,
  setWatchDate,
} from '../data/library'
import { watchUid } from '../data/watchEventId'
import type { TrackedItem } from '../data/types'
import WatchedDateField, { type WatchEntry } from './WatchedDateField'
import { formatWatched } from '../utils/watchedDate'

export default function MovieWatch({ item }: { item: TrackedItem }) {
  // Each watch (including rewatches) is one row in the append-only log.
  const events = useLiveQuery(
    () => db.watchEvents.where('itemId').equals(item.id).toArray(),
    [item.id],
  )
  const count = events?.length ?? 0
  const precision = item.movieWatchedPrecision ?? 'day'

  // Fix a legacy movie whose edited "last on" date drifted from its single watch
  // event (per-watch editing didn't exist when it was set). No-op once they agree.
  useEffect(() => {
    if (count === 1 && item.movieWatchedAt != null) void reconcileMovieWatches(item.id)
  }, [item.id, item.movieWatchedAt, count])

  const watches: WatchEntry[] = (events ?? []).map((e) => ({
    uid: e.uid ?? watchUid(e),
    watchedAt: e.watchedAt,
    precision: e.precision ?? 'day',
    memo: e.memo,
  }))

  return (
    <div className="movie-watch">
      <button className="btn" onClick={() => void markMovieWatched(item.id, count > 0)}>
        {count === 0 ? 'Mark as watched' : 'Log a rewatch'}
      </button>

      {count > 0 && (
        <div className="movie-watch__info">
          <p className="muted movie-watch__count">
            Watched {count} {count === 1 ? 'time' : 'times'}
            {item.movieWatchedAt !== undefined && (
              <> · last on {formatWatched(item.movieWatchedAt, precision)}</>
            )}
          </p>
          <WatchedDateField
            watchedAt={item.movieWatchedAt}
            precision={precision}
            onChange={(ms, p) => void setMovieWatchedDate(item.id, ms, p)}
            onRemove={() => void clearMovieWatched(item.id)}
            watches={watches}
            onEditWatch={(uid, ms, p, memo) => void setWatchDate(uid, ms, p, memo)}
            onRemoveWatch={(uid) => void removeWatch(uid)}
            label="Watched on"
            className="movie-watch__date"
          />
        </div>
      )}
    </div>
  )
}
