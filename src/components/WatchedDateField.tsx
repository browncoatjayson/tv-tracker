import { useState } from 'react'
import {
  formatWatched,
  localDateValue,
  partsToWatched,
  watchedToParts,
  type DatePrecision,
} from '../utils/watchedDate'

// ---------------------------------------------------------------------------
// Shared "watched on" date control, used for movies and episodes.
//
// The inline control is a native date picker (day precision). The ✏️ pencil
// opens a Select-date dialog where the month and/or day can be zeroed out to
// record just a month ("Mar 2020") or a year ("2021"). The date math lives in
// utils/watchedDate so this file only exports the component (fast refresh).
//
// When `watches` is supplied (a title with one or more logged watches/rewatches),
// the dialog lists every watch with a radio so you can pick which one to re-date or
// remove; the inline picker edits the most recent watch. Without it, the control
// edits a single stored date (used by episodes today).
// ---------------------------------------------------------------------------

export interface WatchEntry {
  uid: string
  watchedAt: number
  precision: DatePrecision
  memo?: string
}

export default function WatchedDateField({
  watchedAt,
  precision = 'day',
  onChange,
  onRemove,
  watches,
  onEditWatch,
  onRemoveWatch,
  protectOldest = false,
  label = 'Watched',
  className = 'watched-date',
}: {
  watchedAt?: number
  precision?: DatePrecision
  onChange: (ms: number, precision: DatePrecision) => void
  /** When provided, the Select-date dialog shows a "Remove date" button that
   *  clears the watched mark (unwatches the item). */
  onRemove?: () => void
  /** All logged watches (newest-or-oldest order; sorted here). When present, the
   *  dialog lists them with radios and edits/removes individual watches. */
  watches?: WatchEntry[]
  onEditWatch?: (uid: string, ms: number, precision: DatePrecision, memo: string) => void
  onRemoveWatch?: (uid: string) => void
  /** Episodes: the original (oldest) watch can be re-dated but not removed, so the
   *  dialog never un-watches the episode (that's done via "Mark as unwatched"). */
  protectOldest?: boolean
  label?: string
  className?: string
}) {
  const [editing, setEditing] = useState(false)
  const partial = watchedAt !== undefined && precision !== 'day'
  const multi = !!watches && watches.length > 0 && !!onEditWatch

  // The inline quick-pick edits the most recent watch (so it stays in step with the
  // event log) when watches are supplied; otherwise it edits the single stored date.
  const newest = multi ? watches!.reduce((a, b) => (b.watchedAt >= a.watchedAt ? b : a)) : undefined
  const applyInline = (ms: number, p: DatePrecision) => {
    if (multi && newest) onEditWatch!(newest.uid, ms, p, newest.memo ?? '')
    else onChange(ms, p)
  }

  return (
    // Stop clicks/keys from bubbling to a surrounding clickable row (episodes).
    <span
      className={`watched-date ${className}`}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <span className="muted">{label}</span>
      {partial ? (
        <button type="button" className="watched-date__value" onClick={() => setEditing(true)}>
          {formatWatched(watchedAt, precision)}
        </button>
      ) : (
        <input
          type="date"
          value={watchedAt !== undefined ? localDateValue(watchedAt) : ''}
          onChange={(e) => {
            if (!e.target.value) return
            applyInline(new Date(`${e.target.value}T12:00:00`).getTime(), 'day')
          }}
        />
      )}
      <button
        type="button"
        className="watched-date__edit"
        title={multi ? 'Edit watch dates' : 'Select date — month or year only'}
        aria-label="Select date"
        onClick={() => setEditing(true)}
      >
        ✏️
      </button>
      {editing &&
        (multi ? (
          <WatchListDialog
            watches={[...watches!].sort((a, b) => b.watchedAt - a.watchedAt)}
            protectOldest={protectOldest}
            onCancel={() => setEditing(false)}
            onSave={(uid, y, m, d, memo) => {
              const { ms, precision: p } = partsToWatched(y, m, d)
              onEditWatch!(uid, ms, p, memo)
              setEditing(false)
            }}
            onRemove={
              onRemoveWatch
                ? (uid) => {
                    onRemoveWatch(uid)
                    // Removing the last watch closes the control (it unmounts); for
                    // others, keep the dialog open so you can keep tidying up.
                    if (watches!.length <= 1) setEditing(false)
                  }
                : undefined
            }
          />
        ) : (
          <SelectDateDialog
            initial={watchedAt !== undefined ? watchedToParts(watchedAt, precision) : undefined}
            onCancel={() => setEditing(false)}
            onSave={(y, m, d) => {
              const { ms, precision: p } = partsToWatched(y, m, d)
              onChange(ms, p)
              setEditing(false)
            }}
            onRemove={
              onRemove
                ? () => {
                    onRemove()
                    setEditing(false)
                  }
                : undefined
            }
          />
        ))}
    </span>
  )
}

// Shared month/day/year editor body + live preview. Returned as fields the dialogs
// drive, so the single-date and multi-watch dialogs don't duplicate the inputs.
function DateFields({
  year,
  month,
  day,
  setYear,
  setMonth,
  setDay,
}: {
  year: string
  month: string
  day: string
  setYear: (v: string) => void
  setMonth: (v: string) => void
  setDay: (v: string) => void
}) {
  return (
    <div className="date-fields">
      <label className="date-fields__f">
        <span>Month</span>
        <input
          type="number"
          min="0"
          max="12"
          inputMode="numeric"
          value={month}
          onChange={(e) => setMonth(e.target.value)}
        />
      </label>
      <label className="date-fields__f">
        <span>Day</span>
        <input
          type="number"
          min="0"
          max="31"
          inputMode="numeric"
          value={day}
          onChange={(e) => setDay(e.target.value)}
        />
      </label>
      <label className="date-fields__f date-fields__f--year">
        <span>Year</span>
        <input
          type="number"
          min="1900"
          max="2200"
          inputMode="numeric"
          value={year}
          onChange={(e) => setYear(e.target.value)}
        />
      </label>
    </div>
  )
}

/** Clamp the raw field strings to valid (year, month, day) + validity flags. */
function readParts(year: string, month: string, day: string) {
  const y = Number(year) || 0
  const m = Math.min(Math.max(Number(month) || 0, 0), 12)
  const d = Math.min(Math.max(Number(day) || 0, 0), 31)
  const validYear = y >= 1900 && y <= 2200
  const dayWithoutMonth = d > 0 && m === 0 // a day with no month → only the year is kept
  return { y, m, d, validYear, dayWithoutMonth }
}

function PreviewLine({
  validYear,
  dayWithoutMonth,
  y,
  m,
  d,
}: {
  validYear: boolean
  dayWithoutMonth: boolean
  y: number
  m: number
  d: number
}) {
  return (
    <p className="muted date-fields__preview">
      {validYear
        ? `Will record: ${formatWatched(partsToWatched(y, m, d).ms, partsToWatched(y, m, d).precision)}`
        : 'Enter a valid year.'}
      {dayWithoutMonth && ' (a day needs a month, so only the year is kept)'}
    </p>
  )
}

function SelectDateDialog({
  initial,
  onCancel,
  onSave,
  onRemove,
}: {
  initial?: { year: number; month: number; day: number }
  onCancel: () => void
  onSave: (year: number, month: number, day: number) => void
  onRemove?: () => void
}) {
  const [year, setYear] = useState(() => String(initial?.year ?? new Date().getFullYear()))
  const [month, setMonth] = useState(() => String(initial?.month ?? 0))
  const [day, setDay] = useState(() => String(initial?.day ?? 0))
  const { y, m, d, validYear, dayWithoutMonth } = readParts(year, month, day)

  return (
    <div
      className="modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Select date"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel()
      }}
    >
      <div className="modal">
        <h3>Select date</h3>
        <p className="muted">
          Set the day to <strong>0</strong> to record just the month, or the month to{' '}
          <strong>0</strong> to record just the year.
        </p>
        <DateFields
          year={year}
          month={month}
          day={day}
          setYear={setYear}
          setMonth={setMonth}
          setDay={setDay}
        />
        <PreviewLine validYear={validYear} dayWithoutMonth={dayWithoutMonth} y={y} m={m} d={d} />
        <div className="modal__actions modal__actions--spread">
          {onRemove ? (
            <button type="button" className="btn btn--ghost watched-date__remove" onClick={onRemove}>
              Remove date
            </button>
          ) : (
            <span />
          )}
          <div className="modal__actions-group">
            <button type="button" className="btn btn--ghost" onClick={onCancel}>
              Cancel
            </button>
            <button type="button" className="btn" disabled={!validYear} onClick={() => validYear && onSave(y, m, d)}>
              Save
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

/** Multi-watch variant: a radio list of every logged watch, with the month/day/year
 *  editor bound to the selected one. Save re-dates that watch; Remove deletes it.
 *  With a single watch it collapses to a plain "Select date" dialog (no radio list),
 *  which the Timeline reuses to edit one watch's date + memo. */
export function WatchListDialog({
  watches,
  protectOldest = false,
  onCancel,
  onSave,
  onRemove,
}: {
  watches: WatchEntry[] // newest first
  protectOldest?: boolean
  onCancel: () => void
  onSave: (uid: string, year: number, month: number, day: number, memo: string) => void
  onRemove?: (uid: string) => void
}) {
  const [selected, setSelected] = useState(() => watches[0]?.uid ?? '')
  const current = watches.find((w) => w.uid === selected) ?? watches[0]
  // The original watch (oldest) is the last row, since watches are newest-first.
  const oldestUid = watches.length ? watches[watches.length - 1].uid : undefined
  // If the selected watch was just removed, fall back to the newest remaining one.
  if (current && current.uid !== selected) setSelected(current.uid)
  // Editor fields, re-seeded whenever the selected watch changes.
  const parts = current ? watchedToParts(current.watchedAt, current.precision) : undefined
  const [seed, setSeed] = useState(selected)
  const [year, setYear] = useState(() => String(parts?.year ?? new Date().getFullYear()))
  const [month, setMonth] = useState(() => String(parts?.month ?? 0))
  const [day, setDay] = useState(() => String(parts?.day ?? 0))
  const [memo, setMemo] = useState(() => current?.memo ?? '')
  if (seed !== selected && current) {
    // Selection changed → load that watch's date + memo into the editor (render-time
    // sync, no effect needed; guarded so it runs once per selection change).
    const p = watchedToParts(current.watchedAt, current.precision)
    setYear(String(p.year))
    setMonth(String(p.month))
    setDay(String(p.day))
    setMemo(current.memo ?? '')
    setSeed(selected)
  }
  const { y, m, d, validYear, dayWithoutMonth } = readParts(year, month, day)

  return (
    <div
      className="modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Edit watch dates"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel()
      }}
    >
      <div className="modal">
        <h3>{watches.length > 1 ? 'Edit watch dates' : 'Select date'}</h3>
        {watches.length > 1 && (
          <p className="muted">Pick a watch to re-date or remove.</p>
        )}
        {watches.length > 1 && (
          <ul className="watch-list">
            {watches.map((w, i) => (
              <li key={w.uid}>
                <label className="watch-list__row">
                  <input
                    type="radio"
                    name="watch-pick"
                    checked={w.uid === selected}
                    onChange={() => setSelected(w.uid)}
                  />
                  <span className="watch-list__date">{formatWatched(w.watchedAt, w.precision)}</span>
                  <span className="watch-list__tag muted">
                    {w.memo?.trim() || (i === 0 ? 'Most recent' : `Watch ${watches.length - i}`)}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        )}
        <label className="date-fields__memo">
          <span>Memo</span>
          <input
            type="text"
            value={memo}
            placeholder="e.g. with Sam, at the Alamo"
            maxLength={120}
            onChange={(e) => setMemo(e.target.value)}
          />
        </label>
        <p className="muted">
          Set the day to <strong>0</strong> to record just the month, or the month to{' '}
          <strong>0</strong> to record just the year.
        </p>
        <DateFields
          year={year}
          month={month}
          day={day}
          setYear={setYear}
          setMonth={setMonth}
          setDay={setDay}
        />
        <PreviewLine validYear={validYear} dayWithoutMonth={dayWithoutMonth} y={y} m={m} d={d} />
        <div className="modal__actions modal__actions--spread">
          {/* The original (oldest) watch can be re-dated but not removed when
              protected, so trimming watches never un-watches the item. */}
          {onRemove && current && !(protectOldest && current.uid === oldestUid) ? (
            <button
              type="button"
              className="btn btn--ghost watched-date__remove"
              onClick={() => onRemove(current.uid)}
            >
              {watches.length > 1 ? 'Remove this watch' : 'Remove date'}
            </button>
          ) : (
            <span />
          )}
          <div className="modal__actions-group">
            <button type="button" className="btn btn--ghost" onClick={onCancel}>
              Cancel
            </button>
            <button
              type="button"
              className="btn"
              disabled={!validYear || !current}
              onClick={() => validYear && current && onSave(current.uid, y, m, d, memo)}
            >
              Save
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
