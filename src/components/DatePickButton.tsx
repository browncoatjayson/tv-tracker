import { useRef } from 'react'

/**
 * A compact 🗓 button that opens the browser's native date picker. The native
 * picker gives a "Today" shortcut in most browsers and lets you jump across
 * months and years far faster than stepping one month/week at a time.
 *
 * The real control is a visually-hidden `<input type="date">`; the button triggers
 * its picker via `showPicker()` (with a `.click()` fallback for older browsers).
 * `value` (YYYY-MM-DD) decides which month the picker opens on; `onPick` fires with
 * the chosen YYYY-MM-DD.
 */
export default function DatePickButton({
  value,
  onPick,
  className,
  title = 'Pick a date',
}: {
  value: string
  onPick: (value: string) => void
  className?: string
  title?: string
}) {
  const ref = useRef<HTMLInputElement>(null)
  const open = () => {
    const el = ref.current
    if (!el) return
    try {
      if (typeof el.showPicker === 'function') el.showPicker()
      else el.click()
    } catch {
      // showPicker throws if not allowed (e.g. not a user gesture) — fall back.
      el.click()
    }
  }
  return (
    <span className={`datepick${className ? ` ${className}` : ''}`}>
      <button
        type="button"
        className="btn btn--small btn--ghost datepick__btn"
        onClick={open}
        aria-label={title}
        title={title}
      >
        🗓
      </button>
      <input
        ref={ref}
        type="date"
        className="datepick__input"
        value={value}
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => {
          if (e.target.value) onPick(e.target.value)
        }}
      />
    </span>
  )
}
