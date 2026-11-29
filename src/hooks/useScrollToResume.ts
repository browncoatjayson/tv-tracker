import { useCallback, useEffect, useRef } from 'react'

/**
 * Horizontally scroll a card row to its "resume" card — the one marked with a
 * `data-resume` attribute (the next unwatched episode / game) — once its contents
 * have loaded. Useful for long season/schedule rows (20+ episodes, a sports
 * season) so opening a show or team lands on where you left off instead of the
 * start of the list.
 *
 * It only ever adjusts the ROW's own horizontal scroll, never the page's vertical
 * scroll, so it doesn't jump the page down to the row.
 *
 * The resume target is often wrong on the very first paint: the episode/game list
 * loads from one query while the watched-state comes from a separate (Dexie) live
 * query, so for a tick every item looks unwatched and `data-resume` sits on item 1.
 * To cope, pass `resumeKey` — a string identifying the current resume card. When it
 * changes (because the watched-state finally landed and moved the resume card), the
 * row re-scrolls to the new target. Each run also re-corrects on the next frame and
 * after a short delay, so a late layout settle can't leave it half-aligned. All of
 * this stops the moment the user scrolls the row themselves, so auto-scroll never
 * fights a manual position.
 *
 * @param ready true once the row's cards (including the `data-resume` one, if any)
 *   are rendered. Omitting `resumeKey` keeps the old behaviour: a single scroll on
 *   the first `ready` tick.
 * @param resumeKey a stable id for the current resume card (e.g. `"1:6"`), or null
 *   when there's no resume target. Re-scrolls whenever this changes.
 * @returns `rowRef` to attach to the scrollable row, and `scrollToResume`, a manual
 *   trigger (for a "jump to where I left off" button) that scrolls even after the
 *   user has taken over the row.
 */
export function useScrollToResume<T extends HTMLElement>(ready: boolean, resumeKey?: string | null) {
  const rowRef = useRef<T>(null)
  const userScrolledRef = useRef(false)
  const ranOnceRef = useRef(false)
  const lastKeyRef = useRef<string | null | undefined>(undefined)

  // Position the `data-resume` card a small gutter in from the row's left edge,
  // moving only the row's horizontal scroll. Returns false when there's no target.
  const scrollToResume = useCallback(() => {
    const row = rowRef.current
    if (!row) return false
    const target = row.querySelector<HTMLElement>('[data-resume]')
    if (!target) return false
    const t = target.getBoundingClientRect()
    const r = row.getBoundingClientRect()
    row.scrollLeft += t.left - r.left - 16
    return true
  }, [])

  // Once the user scrolls/drags the row, back off every automatic scroll. (Keyed on
  // `ready` so the listeners attach when the row first appears in the DOM.)
  useEffect(() => {
    const row = rowRef.current
    if (!row) return
    const onUser = () => {
      userScrolledRef.current = true
    }
    const opts: AddEventListenerOptions = { passive: true }
    row.addEventListener('wheel', onUser, opts)
    row.addEventListener('touchstart', onUser, opts)
    row.addEventListener('pointerdown', onUser, opts)
    return () => {
      row.removeEventListener('wheel', onUser)
      row.removeEventListener('touchstart', onUser)
      row.removeEventListener('pointerdown', onUser)
    }
  }, [ready])

  useEffect(() => {
    if (!ready || userScrolledRef.current) return
    if (resumeKey === undefined) {
      // No key supplied: scroll once per mount (legacy behaviour).
      if (ranOnceRef.current) return
      ranOnceRef.current = true
    } else {
      // Only act when the resume target actually changes.
      if (resumeKey === lastKeyRef.current) return
      lastKeyRef.current = resumeKey
    }
    scrollToResume()
    // Re-correct after layout settles (images, late reflow) — unless the user has
    // since taken over the row.
    const raf = requestAnimationFrame(() => {
      if (!userScrolledRef.current) scrollToResume()
    })
    const timer = window.setTimeout(() => {
      if (!userScrolledRef.current) scrollToResume()
    }, 250)
    return () => {
      cancelAnimationFrame(raf)
      clearTimeout(timer)
    }
  }, [ready, resumeKey, scrollToResume])

  return { rowRef, scrollToResume }
}
