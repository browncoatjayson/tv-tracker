import { useSyncExternalStore } from 'react'

// ---------------------------------------------------------------------------
// Appearance preferences — theme (light/dark), UI font, and nav icon set.
//
// These live in localStorage (set before first paint by an inline script in
// index.html to avoid a flash; applyAppearance() re-applies at startup as a
// fallback). Theme and font are applied as data-* attributes on <html> and driven
// by CSS (see index.css); the icon set is read by the nav via the React hooks.
//
// They also ride along in the backup so they follow the user across devices (and
// survive a cache clear + Drive restore) — see getAppearanceBackup / restore-
// Appearance, wired into data/exportImport. A single `updatedAt` stamps the whole
// set for last-write-wins on sync; changing any setting bumps it.
// ---------------------------------------------------------------------------

export type ThemePref = 'dark' | 'light'
export type FontPref = 'system' | 'serif' | 'rounded' | 'mono' | 'dyslexic' | 'hyperlegible'
export type IconSetPref = 'emoji' | 'line' | 'solid'
/** Stats badge section layout: compact earned-icon grid vs. detailed grouped list. */
export type BadgeViewPref = 'compact' | 'list'

const THEMES: ThemePref[] = ['dark', 'light']
const FONTS: FontPref[] = ['system', 'serif', 'rounded', 'mono', 'dyslexic', 'hyperlegible']
const ICON_SETS: IconSetPref[] = ['emoji', 'line', 'solid']
const BADGE_VIEWS: BadgeViewPref[] = ['compact', 'list']

const KEYS = {
  theme: 'tvtracker.pref.theme',
  font: 'tvtracker.pref.font',
  iconSet: 'tvtracker.pref.iconSet',
  badgeView: 'tvtracker.pref.badgeView',
} as const
// When any appearance pref last changed (ms epoch). Kept separate from KEYS (the
// value keys the cross-tab listener watches) and used only for last-write-wins
// when the settings sync across devices.
const UPDATED_KEY = 'tvtracker.pref.updatedAt'

function read<T extends string>(key: string, allowed: T[], fallback: T): T {
  try {
    const v = localStorage.getItem(key)
    return v && (allowed as string[]).includes(v) ? (v as T) : fallback
  } catch {
    return fallback
  }
}

export function getTheme(): ThemePref {
  return read(KEYS.theme, THEMES, 'dark')
}
export function getFont(): FontPref {
  return read(KEYS.font, FONTS, 'system')
}
export function getIconSet(): IconSetPref {
  return read(KEYS.iconSet, ICON_SETS, 'emoji')
}
export function getBadgeView(): BadgeViewPref {
  return read(KEYS.badgeView, BADGE_VIEWS, 'compact')
}

// Same-tab change notifier (the `storage` event only fires in OTHER tabs).
const bus = new EventTarget()
function notify(): void {
  try {
    bus.dispatchEvent(new Event('change'))
  } catch {
    // ignore (non-browser env)
  }
}
function subscribe(cb: () => void): () => void {
  bus.addEventListener('change', cb)
  // Reflect changes made in other tabs too.
  const onStorage = (e: StorageEvent) => {
    if (e.key && (Object.values(KEYS) as string[]).includes(e.key)) {
      applyAppearance()
      cb()
    }
  }
  window.addEventListener('storage', onStorage)
  return () => {
    bus.removeEventListener('change', cb)
    window.removeEventListener('storage', onStorage)
  }
}

function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
  } catch {
    // ignore (private mode / blocked storage)
  }
}

/** Stamp "appearance changed just now" so the newer device wins on sync. */
function touch(): void {
  write(UPDATED_KEY, String(Date.now()))
}

export function setTheme(v: ThemePref): void {
  write(KEYS.theme, v)
  touch()
  applyAppearance()
  notify()
}
export function setFont(v: FontPref): void {
  write(KEYS.font, v)
  touch()
  applyAppearance()
  notify()
}
export function setIconSet(v: IconSetPref): void {
  write(KEYS.iconSet, v)
  touch()
  notify()
}
export function setBadgeView(v: BadgeViewPref): void {
  write(KEYS.badgeView, v)
  touch()
  notify()
}

// --- Backup / cross-device sync (see data/exportImport) ----------------------

export interface AppearanceBackup {
  theme: ThemePref
  font: FontPref
  iconSet: IconSetPref
  badgeView: BadgeViewPref
  /** ms epoch of the last change (0 if never changed — i.e. still defaults). */
  updatedAt: number
}

/** When the appearance prefs last changed (0 = untouched defaults). */
export function getAppearanceUpdatedAt(): number {
  try {
    return Number(localStorage.getItem(UPDATED_KEY)) || 0
  } catch {
    return 0
  }
}

/** The current appearance prefs as a backup record (always safe — falls back to
 *  the defaults, with updatedAt 0, so an untouched device loses to any real
 *  choice on the other side). */
export function getAppearanceBackup(): AppearanceBackup {
  return {
    theme: getTheme(),
    font: getFont(),
    iconSet: getIconSet(),
    badgeView: getBadgeView(),
    updatedAt: getAppearanceUpdatedAt(),
  }
}

/** Apply an appearance record from a backup (validating each field, so junk is
 *  ignored rather than stored). Preserves the record's updatedAt so future
 *  last-write-wins comparisons stay correct. Re-applies + notifies so the UI and
 *  <html> attributes update immediately. */
export function restoreAppearance(blob: Partial<AppearanceBackup>): void {
  if (blob.theme && (THEMES as string[]).includes(blob.theme)) write(KEYS.theme, blob.theme)
  if (blob.font && (FONTS as string[]).includes(blob.font)) write(KEYS.font, blob.font)
  if (blob.iconSet && (ICON_SETS as string[]).includes(blob.iconSet)) {
    write(KEYS.iconSet, blob.iconSet)
  }
  if (blob.badgeView && (BADGE_VIEWS as string[]).includes(blob.badgeView)) {
    write(KEYS.badgeView, blob.badgeView)
  }
  if (typeof blob.updatedAt === 'number') write(UPDATED_KEY, String(blob.updatedAt))
  applyAppearance()
  notify()
}

/** Mirror theme/font onto <html> as data-* attributes so CSS can switch on them.
 *  (The icon set is handled in React, not CSS.) Safe to call repeatedly. */
export function applyAppearance(): void {
  try {
    const el = document.documentElement
    const theme = getTheme()
    el.setAttribute('data-theme', theme)
    el.setAttribute('data-font', getFont())
    // Keep the address-bar / status-bar colour in step with the theme.
    const light = theme === 'light'
    const meta = document.querySelector('meta[name="theme-color"]')
    if (meta) meta.setAttribute('content', light ? '#f1f5f9' : '#0f172a')
  } catch {
    // ignore (non-browser env)
  }
}

// React bindings — getSnapshot returns a stable string primitive, so there's no
// re-render loop.
export function useTheme(): ThemePref {
  return useSyncExternalStore(subscribe, getTheme, () => 'dark')
}
export function useFont(): FontPref {
  return useSyncExternalStore(subscribe, getFont, () => 'system')
}
export function useIconSet(): IconSetPref {
  return useSyncExternalStore(subscribe, getIconSet, () => 'emoji')
}
export function useBadgeView(): BadgeViewPref {
  return useSyncExternalStore(subscribe, getBadgeView, () => 'compact')
}
