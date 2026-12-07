import { markEpisode } from './library'

// ---------------------------------------------------------------------------
// Durable queue for actions the service worker captured while the app wasn't
// running — currently just "Mark watched" tapped from a notification. The SW
// can't safely run the app's full marking logic (watch counts, events, sync),
// so it appends the intent to a tiny IndexedDB queue; the app drains it here,
// applying each via the real markEpisode() so everything (UI, history, sync)
// stays consistent. Drained on startup and whenever the SW pokes an open window.
// ---------------------------------------------------------------------------

const ACTIONS_DB = 'tvtracker-actions'
const ACTIONS_STORE = 'queue'

interface QueuedAction {
  type: string
  itemId?: string
  season?: number
  episode?: number
  ts?: number
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(ACTIONS_DB, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(ACTIONS_STORE, { autoIncrement: true })
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

function deleteKey(db: IDBDatabase, key: IDBValidKey): Promise<void> {
  return new Promise((resolve) => {
    const tx = db.transaction(ACTIONS_STORE, 'readwrite')
    tx.objectStore(ACTIONS_STORE).delete(key)
    tx.oncomplete = () => resolve()
    tx.onerror = () => resolve()
  })
}

/**
 * Apply and clear any queued actions. Idempotent (marking an already-watched
 * episode is a no-op) and best-effort — an item that fails to apply is left in
 * the queue for the next drain. Returns how many were applied.
 */
export async function drainPendingActions(): Promise<number> {
  let db: IDBDatabase
  try {
    db = await openDb()
  } catch {
    return 0
  }
  const entries = await new Promise<{ key: IDBValidKey; value: QueuedAction }[]>((resolve) => {
    const out: { key: IDBValidKey; value: QueuedAction }[] = []
    try {
      const req = db.transaction(ACTIONS_STORE).objectStore(ACTIONS_STORE).openCursor()
      req.onsuccess = () => {
        const cur = req.result
        if (cur) {
          out.push({ key: cur.primaryKey, value: cur.value as QueuedAction })
          cur.continue()
        } else {
          resolve(out)
        }
      }
      req.onerror = () => resolve(out)
    } catch {
      resolve(out)
    }
  })

  let applied = 0
  for (const { key, value } of entries) {
    try {
      if (
        value.type === 'markWatched' &&
        value.itemId &&
        value.season != null &&
        value.episode != null
      ) {
        await markEpisode(value.itemId, value.season, value.episode, true)
        applied++
      }
      await deleteKey(db, key) // applied (or unknown type) → remove it
    } catch {
      // leave it queued; a later drain retries
    }
  }
  return applied
}
