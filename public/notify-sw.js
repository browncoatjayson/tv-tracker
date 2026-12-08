// Imported into the generated service worker (see vite.config workbox.importScripts).
// Handles the "airing soon" push wake-ups, notification taps, and the
// "Mark watched" action (queued so the app applies it when it next runs).

const PUSH_DB = 'tvtracker-push'
const STORE = 'kv'
// A tiny durable queue the app drains (it owns the real marking logic + sync).
const ACTIONS_DB = 'tvtracker-actions'
const ACTIONS_STORE = 'queue'

function openPushDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(PUSH_DB, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}
async function readPushGroups() {
  try {
    const db = await openPushDb()
    return await new Promise((resolve) => {
      const r = db.transaction(STORE).objectStore(STORE).get('groups')
      r.onsuccess = () => resolve(Array.isArray(r.result) ? r.result : [])
      r.onerror = () => resolve([])
    })
  } catch {
    return []
  }
}

function openActionsDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(ACTIONS_DB, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(ACTIONS_STORE, { autoIncrement: true })
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}
// Append an action for the app to apply (e.g. mark an episode watched). Durable,
// so it survives until the app next opens even if nothing is listening now.
async function enqueueAction(action) {
  try {
    const db = await openActionsDb()
    await new Promise((resolve, reject) => {
      const tx = db.transaction(ACTIONS_STORE, 'readwrite')
      tx.objectStore(ACTIONS_STORE).add(action)
      tx.oncomplete = resolve
      tx.onerror = () => reject(tx.error)
    })
  } catch {
    // best-effort
  }
}

const WATCHED_ACTION = [{ action: 'watched', title: '✓ Mark watched' }]

// A push arrives (payload-less) when a notification is due; read the content the
// app stored locally and show the group(s) whose time has just come.
self.addEventListener('push', (event) => {
  event.waitUntil(
    (async () => {
      const icon = `${self.registration.scope}pwa-192.png`
      // Monochrome/transparent silhouette for the status-bar badge (Android tints
      // its alpha mask, so a full-color icon would render as a solid square).
      const badge = `${self.registration.scope}notify-badge.png`
      const url = `${self.registration.scope}#/upcoming`
      const groups = await readPushGroups()
      const now = Date.now()
      // A bit wider than the push TTL (1800s) + the cron's ~6-min grace, so a
      // delivery delayed by overnight Doze/battery-saver still resolves to the real
      // show rather than falling through to the generic fallback below.
      const due = groups.filter((g) => g.fireAt <= now && g.fireAt > now - 45 * 60 * 1000)
      if (due.length === 0) {
        // Keep the browser's userVisibleOnly promise even if we have no content.
        await self.registration.showNotification('New episodes starting soon', {
          body: 'Open TV Tracker to see what’s on.',
          tag: 'airing-fallback',
          icon,
          badge,
          data: { url },
        })
        return
      }
      for (const g of due) {
        await self.registration.showNotification(g.title, {
          body: g.body,
          tag: g.tag,
          renotify: true,
          // A single show's poster personalizes the notification; else the app icon.
          icon: g.icon || icon,
          // Big hero image (Windows/Edge + Android); portrait poster is cropped.
          image: g.icon,
          badge,
          actions: g.mark ? WATCHED_ACTION : [],
          data: { url, mark: g.mark },
        })
      }
    })(),
  )
})

// Tell any open app window to drain the action queue now (so a mark shows up live
// while the app is open; otherwise it's applied on next launch).
async function pokeClientsToDrain() {
  const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
  for (const w of wins) w.postMessage({ type: 'drain-actions' })
}

async function focusOrOpen(url) {
  const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
  for (const w of wins) {
    if ('focus' in w) {
      await w.focus()
      if ('navigate' in w) w.navigate(url).catch(() => {})
      return
    }
  }
  if (self.clients.openWindow) await self.clients.openWindow(url)
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const data = (event.notification && event.notification.data) || {}

  // "Mark watched" button: queue the mark and nudge any open window to apply it.
  // We deliberately don't open the app — the tap should be a quiet, one-step action.
  if (event.action === 'watched' && data.mark) {
    event.waitUntil(
      (async () => {
        await enqueueAction({ type: 'markWatched', ...data.mark, ts: Date.now() })
        await pokeClientsToDrain()
      })(),
    )
    return
  }

  // Body tap: focus an open app window (or open one).
  event.waitUntil(focusOrOpen(data.url || self.registration.scope))
})
