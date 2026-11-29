import type { ReactNode } from 'react'
import type { IconSetPref } from '../data/prefs'

// Nav-bar tab icons for the selectable sets (Settings → Appearance).
//  - 'emoji'  → the original emoji glyphs (rendered by Layout, not here)
//  - 'line'   → monochrome outline icons
//  - 'solid'  → monochrome filled icons
// All use currentColor, so they inherit the tab's muted/active colour.

export type NavIconName = 'library' | 'search' | 'upcoming' | 'settings'

const LINE: Record<NavIconName, ReactNode> = {
  library: (
    <>
      <rect x="2" y="6" width="20" height="13" rx="2" />
      <path d="M8 3l4 3 4-3" />
      <line x1="8" y1="22" x2="16" y2="22" />
    </>
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="7" />
      <line x1="21" y1="21" x2="16.65" y2="16.65" />
    </>
  ),
  upcoming: (
    <>
      <rect x="3" y="4" width="18" height="18" rx="2" />
      <line x1="16" y1="2" x2="16" y2="6" />
      <line x1="8" y1="2" x2="8" y2="6" />
      <line x1="3" y1="10" x2="21" y2="10" />
    </>
  ),
  settings: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </>
  ),
}

const SOLID: Record<NavIconName, ReactNode> = {
  library: (
    <>
      <rect x="2" y="6" width="20" height="13" rx="2" />
      <path d="M7.5 2.5l4.5 3 4.5-3L17.8 4 14 6.5h-4L6.2 4z" />
      <rect x="8" y="21" width="8" height="1.6" rx="0.8" />
    </>
  ),
  search: (
    <>
      <path d="M11 2a9 9 0 1 0 5.6 16.05l3.67 3.68a1.4 1.4 0 0 0 2-2l-3.68-3.67A9 9 0 0 0 11 2zm0 3a6 6 0 1 1 0 12 6 6 0 0 1 0-12z" />
    </>
  ),
  upcoming: (
    <>
      <path d="M7 1.5a1 1 0 0 1 1 1V4h8V2.5a1 1 0 1 1 2 0V4h1a2 2 0 0 1 2 2v2H3V6a2 2 0 0 1 2-2h1V2.5a1 1 0 0 1 1-1z" />
      <path d="M3 10h18v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
    </>
  ),
  settings: (
    <>
      <path d="M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zm0 2.4a1.6 1.6 0 1 1 0 3.2 1.6 1.6 0 0 1 0-3.2z" />
      <path d="M10.3 2.3a1 1 0 0 1 1-.8h1.4a1 1 0 0 1 1 .8l.3 1.7a7.6 7.6 0 0 1 1.6.95l1.63-.63a1 1 0 0 1 1.23.45l.7 1.2a1 1 0 0 1-.23 1.28l-1.33 1.07a7.7 7.7 0 0 1 0 1.86l1.33 1.07a1 1 0 0 1 .23 1.28l-.7 1.2a1 1 0 0 1-1.23.45l-1.63-.63a7.6 7.6 0 0 1-1.6.95l-.3 1.7a1 1 0 0 1-1 .8h-1.4a1 1 0 0 1-1-.8l-.3-1.7a7.6 7.6 0 0 1-1.6-.95l-1.63.63a1 1 0 0 1-1.23-.45l-.7-1.2a1 1 0 0 1 .23-1.28l1.33-1.07a7.7 7.7 0 0 1 0-1.86L3.1 9.08a1 1 0 0 1-.23-1.28l.7-1.2a1 1 0 0 1 1.23-.45l1.63.63a7.6 7.6 0 0 1 1.6-.95z" />
    </>
  ),
}

export default function NavTabIcon({ name, set }: { name: NavIconName; set: IconSetPref }) {
  const line = set === 'line'
  return (
    <svg
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill={line ? 'none' : 'currentColor'}
      stroke={line ? 'currentColor' : 'none'}
      strokeWidth={line ? 2 : undefined}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {line ? LINE[name] : SOLID[name]}
    </svg>
  )
}
