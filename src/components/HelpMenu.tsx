import { useEffect, useRef, useState } from 'react'
import { openSupportEmail, type FeedbackKind } from '../data/support'
import FeedbackDialog from './FeedbackDialog'

// The lightbulb "Help & ideas" control for the Settings → About card. A small
// dropdown (modelled on the sort/filter popovers) gathers the support actions and
// the legal/info links in one place, plus hosts the feedback form dialogs.

export default function HelpMenu() {
  const [open, setOpen] = useState(false)
  const [dialog, setDialog] = useState<FeedbackKind | null>(null)
  const wrapRef = useRef<HTMLDivElement>(null)

  // Close on outside click or Escape (same pattern as the filter popover).
  useEffect(() => {
    if (!open) return
    function onDown(e: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false)
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  function contactSupport() {
    setOpen(false)
    openSupportEmail('TV Tracker — Support')
  }

  function openDialog(kind: FeedbackKind) {
    setOpen(false)
    setDialog(kind)
  }

  return (
    <div className="help-wrap" ref={wrapRef}>
      <button
        type="button"
        className={`help-btn${open ? ' help-btn--active' : ''}`}
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label="Help &amp; ideas"
        title="Help &amp; ideas"
        onClick={() => setOpen((o) => !o)}
      >
        <svg
          width="20"
          height="20"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M9 18h6" />
          <path d="M10 22h4" />
          <path d="M15.09 14c.18-.98.65-1.74 1.41-2.5A4.65 4.65 0 0 0 18 8 6 6 0 0 0 6 8c0 1 .23 2.23 1.5 3.5.76.76 1.23 1.52 1.41 2.5" />
        </svg>
      </button>

      {open && (
        <div className="help-menu" role="menu" aria-label="Help &amp; ideas">
          <span className="help-menu__label">Support</span>
          <button type="button" className="help-menu__item" role="menuitem" onClick={contactSupport}>
            Contact support
          </button>
          <button
            type="button"
            className="help-menu__item"
            role="menuitem"
            onClick={() => openDialog('bug')}
          >
            Report a problem
          </button>
          <button
            type="button"
            className="help-menu__item"
            role="menuitem"
            onClick={() => openDialog('feature')}
          >
            Request a feature
          </button>

          <hr className="help-menu__sep" />

          <span className="help-menu__label">About</span>
          <a className="help-menu__item" role="menuitem" href="/privacy.html">
            Privacy policy
          </a>
          <a className="help-menu__item" role="menuitem" href="/terms.html">
            Terms
          </a>
          <a className="help-menu__item" role="menuitem" href="/attributions.html">
            Attributions
          </a>
          <a className="help-menu__item" role="menuitem" href="/release-notes.html">
            Release notes
          </a>
        </div>
      )}

      {dialog && <FeedbackDialog kind={dialog} onClose={() => setDialog(null)} />}
    </div>
  )
}
