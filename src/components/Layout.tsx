import { Suspense, useEffect, useState } from 'react'
import { Link, NavLink, Outlet } from 'react-router-dom'
import { db } from '../data/db'
import { startIndexing, useIndexProgress } from '../data/episodeIndex'
import { pingStats } from '../data/stats'
import {
  hasGoogleClientId,
  hasLiveToken,
  recordSynced,
  syncNow,
  wasConnected,
} from '../data/driveSync'
import UpdatePrompt from './UpdatePrompt'
import NoticeHost from './NoticeHost'
import DriveReauthPrompt from './DriveReauthPrompt'
import ConfirmHost from './ConfirmHost'
import BadgeToastHost from './BadgeToastHost'
import NotificationScheduler from './NotificationScheduler'
import { drainPendingActions } from '../data/pendingActions'
import { useBadgeWatcher } from '../hooks/useBadgeWatcher'
import { useIconSet } from '../data/prefs'
import NavTabIcon, { type NavIconName } from './NavTabIcon'
import UserAvatar from './UserAvatar'

// Tabs shown in the nav bar. A single source of truth keeps the markup tidy.
// `icon` is the emoji (default set); `name` selects the SVG for the line/solid sets.
const TABS = [
  { to: '/library', label: 'Library', icon: '📺', name: 'library' },
  { to: '/search', label: 'Search', icon: '🔍', name: 'search' },
  { to: '/upcoming', label: 'Upcoming', icon: '🗓️', name: 'upcoming' },
  { to: '/settings', label: 'Settings', icon: '⚙️', name: 'settings' },
] as const satisfies readonly { to: string; label: string; icon: string; name: NavIconName }[]

export default function Layout() {
  // When Drive is linked but this session has no token yet (cold start), prompt
  // the user to sign in rather than attempting a silent refresh — see the effect.
  const [needsReauth, setNeedsReauth] = useState(false)
  const iconSet = useIconSet()

  // Warm the index (and the shared TMDB cache it populates) on launch, so a show
  // just added or pulled in by a sync is ready on Library/Upcoming without first
  // opening Stats. No-ops when everything is already indexed.
  useEffect(() => {
    void startIndexing()
    // Anonymous once-per-day usage ping (no-op unless VITE_STATS_API is set).
    void pingStats()
  }, [])

  // On launch: ask the browser to persist our storage (so it isn't auto-evicted
  // under pressure — won't stop a manual data clear, but helps otherwise), then
  // handle Drive for a connected user.
  useEffect(() => {
    try {
      void navigator.storage?.persist?.()
    } catch {
      // ignore
    }
    if (!wasConnected() || !hasGoogleClientId()) return
    if (hasLiveToken()) {
      // We already hold a valid token this session — sync silently, no popup.
      void syncNow(false)
        .then((r) => recordSynced(r.syncedAt))
        .catch(() => {})
      return
    }
    // Cold start: GIS tokens live only in memory, so there's nothing to refresh
    // silently. Attempting it opens an account-chooser popup the PWA blocks
    // ("Popup blocked"). Prompt the user to sign in from a real click instead —
    // but only when there's a library to keep syncing. An empty library already
    // shows the Welcome screen (with its own Drive restore), so we don't double up.
    void db.trackedItems.count().then((n) => {
      // A new session with no token means the sign-in has lapsed; prompt a re-auth.
      // (The one-time "Welcome Back!" badge persists — it's no longer re-awarded.)
      if (n > 0) setNeedsReauth(true)
    })
  }, [])

  // Apply any "Mark watched" actions tapped from a notification — on launch, and
  // live when the service worker pokes us (so it updates while the app is open).
  useEffect(() => {
    void drainPendingActions()
    const sw = navigator.serviceWorker
    if (!sw) return
    const onMsg = (e: MessageEvent) => {
      if (e.data?.type === 'drain-actions') void drainPendingActions()
    }
    sw.addEventListener('message', onMsg)
    return () => sw.removeEventListener('message', onMsg)
  }, [])

  // Award gamification badges as milestones are hit (confetti toast on earn).
  useBadgeWatcher()

  return (
    <div className="app-shell">
      <header className="app-header">
        <AppTitle />
        <div className="app-header__right">
          <IndexIndicator />
          <UserButton />
        </div>
      </header>

      <main className="app-main">
        {/* Child route renders here. Each view is lazy-loaded (see App), so a
            brief fallback shows while its chunk arrives on first navigation. */}
        <Suspense fallback={<p className="muted">Loading…</p>}>
          <Outlet />
        </Suspense>
      </main>

      {needsReauth && <DriveReauthPrompt onDone={() => setNeedsReauth(false)} />}
      <UpdatePrompt />
      <NoticeHost />
      <ConfirmHost />
      <BadgeToastHost />
      <NotificationScheduler />

      {/* Bottom tab bar — the mobile-app feel, also works fine on desktop. */}
      <nav className="app-nav" aria-label="Primary">
        {TABS.map((tab) => (
          <NavLink
            key={tab.to}
            to={tab.to}
            className={({ isActive }) => `nav-tab${isActive ? ' nav-tab--active' : ''}`}
          >
            <span className="nav-tab__icon" aria-hidden="true">
              {iconSet === 'emoji' ? tab.icon : <NavTabIcon name={tab.name} set={iconSet} />}
            </span>
            <span className="nav-tab__label">{tab.label}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  )
}

/** Header avatar button → personal stats. Shows the custom/Google avatar. */
function UserButton() {
  return (
    <Link to="/stats" className="user-btn" aria-label="Your stats" title="Your stats">
      <UserAvatar className="user-btn__img" />
    </Link>
  )
}

/** Header brand: the app icon plus the title. While the episode index is
 *  rebuilding, the text is hidden (the icon stays) so the progress indicator has
 *  room — otherwise the title wraps and the header grows mid-rebuild. */
function AppTitle() {
  const { status, total } = useIndexProgress()
  const indexing = status === 'running' && total > 0
  return (
    <h1 className="app-title">
      <img className="app-title__icon" src={`${import.meta.env.BASE_URL}app-icon.svg`} alt="" />
      {!indexing && <span className="app-title__text">TV Tracker</span>}
    </h1>
  )
}

/** Small header indicator shown while the episode search index is building. */
function IndexIndicator() {
  const { status, done, total } = useIndexProgress()
  if (status !== 'running' || total === 0) return null
  const pct = Math.round((done / total) * 100)
  return (
    <div className="index-indicator" title="Building episode search index">
      <span>
        Indexing episodes… {done}/{total}
      </span>
      <div className="index-indicator__bar">
        <div className="index-indicator__fill" style={{ width: `${pct}%` }} />
      </div>
    </div>
  )
}
