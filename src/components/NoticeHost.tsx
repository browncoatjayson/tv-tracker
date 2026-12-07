import { useEffect, useState } from 'react'
import ToastOverlay from './ToastOverlay'
import { activeNotice, dismissNotice } from '../data/notices'
import { markFlag } from '../data/appFlags'

/**
 * Shows the first eligible one-time notice (see data/notices.ts) as a full-screen,
 * dismissable toast. The notice is chosen once on mount and marked seen right away,
 * so it appears at most once per year; the Dismiss button (and a backdrop click)
 * just closes it for now. A notice may also latch an app flag the first time it's
 * shown, which awards its badge (e.g. the anniversary notice → "Happy Anniversary").
 */
export default function NoticeHost() {
  const [active] = useState(() => activeNotice())
  const [open, setOpen] = useState(true)

  // Latch "seen" (and the badge flag, if any) after the first render — not during
  // it — so the notice never shows again, even across reloads within its window.
  useEffect(() => {
    if (!active) return
    dismissNotice(active.notice.id, active.year)
    if (active.notice.flag) markFlag(active.notice.flag)
  }, [active])

  if (!active || !open) return null

  return (
    <ToastOverlay onBackdrop={() => setOpen(false)}>
      <div className="update-toast notice-toast" role="status">
        <span className="notice-toast__msg">
          {active.parts.map((part, i) =>
            'href' in part ? (
              <a key={i} href={part.href} target="_blank" rel="noopener noreferrer">
                {part.text}
              </a>
            ) : (
              <span key={i}>{part.text}</span>
            ),
          )}
        </span>
        <button className="btn btn--small" onClick={() => setOpen(false)}>
          Dismiss
        </button>
      </div>
    </ToastOverlay>
  )
}
