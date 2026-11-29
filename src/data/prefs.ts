import { useSyncExternalStore } from 'react'

// ---------------------------------------------------------------------------
// Appearance preferences — theme (light/dark), UI font, and nav icon set.
//
// These are per-device cosmetics, so they live in localStorage (like appFlags)
// and are NOT part of a backup/sync — moving devices shouldn't drag your font
// choice along. Theme and font are applied as data-* attributes on <html> and
// driven entirely by CSS (see index.css); the icon set is read by the nav via
// the React hooks below. An inline script in index.html applies theme/font
// before first paint to avoid a flash, and applyAppearance() re-applies them at
// startup as a fallback.
// ---------------------------------------------------------------------------

export type ThemePref = 'dark' | 'light'
export type FontPref = 'system' | 'serif' | 'rounded' | 'mono' | 'dyslexic' | 'hyperlegible'
export type IconSetPref = 'emoji' | 'line' | 'solid'

const THEMES: ThemePref[] = ['dark', 'light']
const FONTS: FontPref[] = ['system', 'serif', 'rounded', 'mono', 'dyslexic', 'hyperlegible']
const ICON_SETS: IconSetPref[] = ['emoji', 'line', 'solid']

const KEYS = {
  theme: 'tvtracker.pref.theme',
  font: 'tvtracker.pref.font',
  iconSet: 'tvtracker.pref.iconSet',
} as const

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

export function setTheme(v: ThemePref): void {
  write(KEYS.theme, v)
  applyAppearance()
  notify()
}
export function setFont(v: FontPref): void {
  write(KEYS.font, v)
  applyAppearance()
  notify()
}
export function setIconSet(v: IconSetPref): void {
  write(KEYS.iconSet, v)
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
