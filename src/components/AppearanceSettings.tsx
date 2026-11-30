import {
  setFont,
  setIconSet,
  setTheme,
  useFont,
  useIconSet,
  useTheme,
  type FontPref,
  type IconSetPref,
  type ThemePref,
} from '../data/prefs'
import { scheduleAutoSync } from '../data/autoSync'
import NavTabIcon from './NavTabIcon'

// Settings → Appearance: theme (light/dark), UI font, and nav icon set. All are
// per-device cosmetics stored in localStorage (see data/prefs).

const THEME_OPTS: { value: ThemePref; label: string }[] = [
  { value: 'dark', label: 'Dark' },
  { value: 'light', label: 'Light' },
]

// `preview` mirrors the CSS stacks in index.css so each option renders in its own
// face. The bundled faces (OpenDyslexic/Atkinson) load on demand via @font-face.
const FONT_OPTS: { value: FontPref; label: string; preview: string }[] = [
  { value: 'system', label: 'System', preview: 'system-ui, sans-serif' },
  { value: 'serif', label: 'Serif', preview: 'Georgia, Cambria, serif' },
  { value: 'rounded', label: 'Rounded', preview: "ui-rounded, 'SF Pro Rounded', 'Segoe UI Variable Display', 'Nunito', 'Varela Round', system-ui, sans-serif" },
  { value: 'mono', label: 'Mono', preview: "ui-monospace, Menlo, Consolas, monospace" },
  { value: 'hyperlegible', label: 'Legible', preview: "'Atkinson Hyperlegible', system-ui, sans-serif" },
  { value: 'dyslexic', label: 'Dyslexic', preview: "'OpenDyslexic', system-ui, sans-serif" },
]

const ICON_OPTS: { value: IconSetPref; label: string }[] = [
  { value: 'emoji', label: 'Emoji' },
  { value: 'line', label: 'Line' },
  { value: 'solid', label: 'Solid' },
]

export default function AppearanceSettings() {
  const theme = useTheme()
  const font = useFont()
  const iconSet = useIconSet()

  return (
    <section className="card">
      <h2>Appearance</h2>
      <p className="muted">
        Personalize how TV Tracker looks. Your choices follow you across devices when Drive sync is
        on.
      </p>

      <div className="field">
        <span className="field__label">Theme</span>
        <div className="appr-seg" role="group" aria-label="Theme">
          {THEME_OPTS.map((o) => (
            <button
              key={o.value}
              type="button"
              className={`appr-seg__btn${theme === o.value ? ' appr-seg__btn--active' : ''}`}
              aria-pressed={theme === o.value}
              onClick={() => {
                setTheme(o.value)
                scheduleAutoSync()
              }}
            >
              {o.label}
            </button>
          ))}
        </div>
      </div>

      <div className="field">
        <span className="field__label">Font</span>
        <div className="appr-seg appr-seg--wrap" role="group" aria-label="Font">
          {FONT_OPTS.map((o) => (
            <button
              key={o.value}
              type="button"
              className={`appr-seg__btn${font === o.value ? ' appr-seg__btn--active' : ''}`}
              aria-pressed={font === o.value}
              // Preview each option in its own face (bundled faces load via
              // @font-face in index.css).
              style={{ fontFamily: o.preview }}
              onClick={() => {
                setFont(o.value)
                scheduleAutoSync()
              }}
            >
              {o.label}
            </button>
          ))}
        </div>
      </div>

      <div className="field">
        <span className="field__label">Nav icons</span>
        <div className="appr-seg" role="group" aria-label="Navigation icons">
          {ICON_OPTS.map((o) => (
            <button
              key={o.value}
              type="button"
              className={`appr-seg__btn appr-seg__btn--icon${iconSet === o.value ? ' appr-seg__btn--active' : ''}`}
              aria-pressed={iconSet === o.value}
              onClick={() => {
                setIconSet(o.value)
                scheduleAutoSync()
              }}
            >
              <span className="appr-seg__icon" aria-hidden="true">
                {o.value === 'emoji' ? '📺' : <NavTabIcon name="library" set={o.value} />}
              </span>
              {o.label}
            </button>
          ))}
        </div>
      </div>
    </section>
  )
}
