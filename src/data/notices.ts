import type { AppFlag } from './appFlags'

// ---------------------------------------------------------------------------
// One-time "heads up" notices — a lightweight way to tell users about a change
// (a new feature, a seasonal item, an anniversary) with a full-screen,
// dismissable toast.
//
// Notices are ANNUAL: each has a month/day window that recurs every year, and is
// shown at most once PER YEAR per device. A one-way localStorage latch keyed by
// `${id}.${year}` records that a given year's occurrence has been seen
// (device-local, NOT part of a backup — same as the App-badge flags in
// appFlags.ts). A notice can also latch an app flag the first time it's shown, to
// award a badge (see `flag`). To add an announcement, drop an entry in NOTICES.
// ---------------------------------------------------------------------------

/** The year TV Tracker launched — anchors the anniversary count. */
export const RELEASE_YEAR = 2026

/** A month/day in the calendar year (month is 1–12). */
export interface MonthDay {
  month: number
  day: number
}

/** A rendered notice body is a list of text / link spans. */
export type NoticePart =
  | { text: string }
  | { text: string; href: string }

export interface AppNotice {
  /** Base id. The per-year "seen" key is `${id}.${year}`, so this never changes. */
  id: string
  /** Inclusive annual window; the notice shows each year while today is within it.
   *  Both bounds must sit in the same calendar year (no Dec→Jan wrap). */
  start: MonthDay
  end: MonthDay
  /** First calendar year the notice runs — it never shows before this. */
  baseYear: number
  /** Build the message body for a given occurrence year. */
  render: (year: number) => NoticePart[]
  /** Optional one-way app flag latched the first time the notice is shown, e.g. to
   *  award a badge. (The badge itself is earned once; see badges.ts.) */
  flag?: AppFlag
}

/** Ordinal for a positive integer: 1→"1st", 2→"2nd", 3→"3rd", 11→"11th"… */
function ordinal(n: number): string {
  const rem100 = n % 100
  if (rem100 >= 11 && rem100 <= 13) return `${n}th`
  switch (n % 10) {
    case 1:
      return `${n}st`
    case 2:
      return `${n}nd`
    case 3:
      return `${n}rd`
    default:
      return `${n}th`
  }
}

const SMALL_NUMBERS = [
  'zero',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
]

/** "one year", "two years", "11 years" — spelled out for small counts. */
function yearsPhrase(n: number): string {
  const word = n < SMALL_NUMBERS.length ? SMALL_NUMBERS[n] : String(n)
  return `${word} ${n === 1 ? 'year' : 'years'}`
}

// Active + upcoming notices. Order is priority: the first eligible one shows.
export const NOTICES: AppNotice[] = [
  {
    id: 'rewind',
    start: { month: 12, day: 15 },
    end: { month: 12, day: 31 },
    baseYear: 2026,
    render: (year) => [
      {
        text: `${year} Rewind is here! Click the 📼 icon on your Stats page to see your year in review.`,
      },
    ],
  },
  {
    id: 'anniversary',
    start: { month: 10, day: 1 },
    end: { month: 10, day: 7 },
    // 1st anniversary is the first October after launch.
    baseYear: RELEASE_YEAR + 1,
    flag: 'anniversary',
    render: (year) => {
      const years = year - RELEASE_YEAR
      return [
        {
          text: `It's our ${ordinal(years)} Anniversary! TV Tracker came out ${yearsPhrase(
            years,
          )} ago. Check out our `,
        },
        { text: 'Release Notes', href: '/release-notes.html' },
        { text: ' to see how much has changed.' },
      ]
    },
  },
]

const PREFIX = 'tvtracker.notice.'

const mmdd = (m: MonthDay) => m.month * 100 + m.day

function seen(key: string): boolean {
  try {
    return localStorage.getItem(PREFIX + key) === '1'
  } catch {
    return false
  }
}

/** A notice chosen for display: the definition plus the occurrence year. */
export interface ActiveNotice {
  notice: AppNotice
  year: number
  parts: NoticePart[]
}

/** The first notice that's within its window this year and hasn't been seen. */
export function activeNotice(now = new Date()): ActiveNotice | null {
  const year = now.getFullYear()
  const today = (now.getMonth() + 1) * 100 + now.getDate()
  for (const n of NOTICES) {
    if (year < n.baseYear) continue
    if (today < mmdd(n.start) || today > mmdd(n.end)) continue
    if (seen(`${n.id}.${year}`)) continue
    return { notice: n, year, parts: n.render(year) }
  }
  return null
}

/** Mark this year's occurrence seen (idempotent) so it never shows again. */
export function dismissNotice(id: string, year: number): void {
  try {
    localStorage.setItem(`${PREFIX}${id}.${year}`, '1')
  } catch {
    // ignore (private mode / blocked storage)
  }
}
