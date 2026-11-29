import { useEffect, useState } from 'react'

/**
 * A one-line free-text note shown under a title's/episode's description. When
 * `editing` (toggled by the pencil in the links row) it's an input that saves on
 * each keystroke; otherwise it renders the saved note, or nothing when empty.
 */
export default function NoteField({
  note,
  editing,
  onChange,
  placeholder = 'Add a note…',
}: {
  note?: string
  editing: boolean
  onChange: (note: string) => void
  placeholder?: string
}) {
  const [draft, setDraft] = useState(note ?? '')
  // Re-sync the draft from the stored note when not actively editing (e.g. a sync
  // updated it); while editing, the local draft owns the field to avoid cursor jumps.
  useEffect(() => {
    if (!editing) setDraft(note ?? '')
  }, [note, editing])

  if (editing) {
    return (
      <input
        className="note-field__input"
        type="text"
        value={draft}
        placeholder={placeholder}
        maxLength={280}
        autoFocus
        onChange={(e) => {
          setDraft(e.target.value)
          onChange(e.target.value)
        }}
      />
    )
  }
  if (!note?.trim()) return null
  return <p className="note-field">{note}</p>
}
