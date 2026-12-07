import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client'
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister'
import { del, get, set } from 'idb-keyval'
import { HashRouter } from 'react-router-dom'
import App from './App.tsx'
import { completeSignInFromRedirect } from './api/trakt'
import { queryClient } from './data/queryClient'
import { applyAppearance } from './data/prefs'
import { backfillRewatchFlags } from './data/library'
import './index.css'

// Mirror the saved theme/font onto <html> (the inline script in index.html does
// this before first paint; this is the belt-and-braces fallback for dev/HMR).
applyAppearance()

const HOUR = 1000 * 60 * 60
const DAY = HOUR * 24

// Persist the cache to IndexedDB so refreshing / reopening the app doesn't
// re-fetch show details, air times, etc. — it reloads from the saved cache.
const persister = createAsyncStoragePersister({
  storage: { getItem: get, setItem: set, removeItem: del },
  key: 'tvtracker.queryCache',
  throttleTime: 1000,
})

// HashRouter keeps routing entirely client-side (URLs look like /#/library) —
// bulletproof on GitHub Pages with no server config.
function render() {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <PersistQueryClientProvider
        client={queryClient}
        persistOptions={{
          persister,
          maxAge: DAY,
          // Bumped from v4 so the old, bloated (pre-slim) cache is discarded once
          // on upgrade; it then rebuilds from the slimmed detail/episode payloads.
          buster: 'v5',
        }}
      >
        <HashRouter>
          <App />
        </HashRouter>
      </PersistQueryClientProvider>
    </StrictMode>,
  )
}

// If we're returning from a Trakt OAuth redirect (?code=…), finish sign-in and
// clean the URL before the app mounts; otherwise render immediately.
if (new URLSearchParams(window.location.search).has('code')) {
  completeSignInFromRedirect().finally(render)
} else {
  render()
}

// One-time: reconcile rewatch flags with episode counts for pre-existing data.
// Deferred a few seconds so it never competes with first paint (guarded to run
// once per device; the data layer keeps the flag current from then on).
setTimeout(() => void backfillRewatchFlags(), 4000)
