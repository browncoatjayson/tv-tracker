import { useEffect, useRef, useState } from 'react'
import ToastOverlay from './ToastOverlay'
import { markFlag } from '../data/appFlags'
import { formatDuration, rewindShareText, type RewindStats, type RewindWindow } from '../data/rewind'

/**
 * The "Year Rewind" recap — a party-poster modal with the year's totals and a
 * Share button that copies a ready-to-paste social post. Opening it earns the
 * "Year Rewound" badge (via the one-way `rewound` flag the badge watcher reads).
 */
export default function RewindModal({
  win,
  stats,
  onClose,
}: {
  win: RewindWindow
  stats: RewindStats
  onClose: () => void
}) {
  const [copied, setCopied] = useState(false)
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Looking at your Rewind is the achievement — latch the badge on open.
  useEffect(() => markFlag('rewound'), [])

  // Close on Escape, like the app's other modals.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  useEffect(() => () => {
    if (copyTimer.current) clearTimeout(copyTimer.current)
  }, [])

  async function share(): Promise<void> {
    const text = rewindShareText(win.year, stats.totalMinutes)
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      // Fallback for the rare no-Clipboard-API case (non-secure context).
      try {
        const ta = document.createElement('textarea')
        ta.value = text
        ta.style.position = 'fixed'
        ta.style.opacity = '0'
        document.body.appendChild(ta)
        ta.select()
        document.execCommand('copy')
        document.body.removeChild(ta)
      } catch {
        return // Couldn't copy — don't claim we did.
      }
    }
    setCopied(true)
    if (copyTimer.current) clearTimeout(copyTimer.current)
    copyTimer.current = setTimeout(() => setCopied(false), 2400)
  }

  const nf = (n: number) => n.toLocaleString()

  return (
    <ToastOverlay onBackdrop={onClose}>
      <div className="rewind" role="dialog" aria-modal="true" aria-label={`${win.year} Rewind`}>
        <div className="rewind__top">
          <span className="rewind__vcr" aria-hidden="true">
            📼
          </span>
          <button type="button" className="btn rewind__share" onClick={() => void share()}>
            <span aria-hidden="true">🔗</span> Share
          </button>
        </div>

        <h2 className="rewind__title">{win.year} Rewind</h2>

        <p className="rewind__counts">
          {nf(stats.movies)} movies · {nf(stats.episodes)} episodes · {nf(stats.games)} sports
        </p>

        <div className="rewind__split">
          <span>
            📺 TV · <strong>{formatDuration(stats.tvMinutes)}</strong>
          </span>
          <span>
            🎬 Movies · <strong>{formatDuration(stats.movieMinutes)}</strong>
          </span>
        </div>

        <p className="rewind__total" title="Total time watched this year">
          {formatDuration(stats.totalMinutes)}
        </p>

        <button type="button" className="btn btn--ghost rewind__close" onClick={onClose}>
          Thanks for using TV Tracker!
        </button>

        {copied && (
          <div className="rewind__toast" role="status">
            Copied to clipboard, ready to post.
          </div>
        )}
      </div>
    </ToastOverlay>
  )
}
