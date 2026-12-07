// ---------------------------------------------------------------------------
// US public holidays, computed locally (no network — the app is offline-first).
// This mirrors Google's "Holidays in United States" calendar closely enough for
// the "Tradition" badge: the federal holidays plus the widely-observed cultural
// days families gather around (Halloween, Valentine's, Christmas Eve, New Year's
// Eve, Easter). A date is tested against the viewer's LOCAL calendar day.
// ---------------------------------------------------------------------------

/** Day-of-month for the nth given weekday of a month (weekday: 0=Sun … 6=Sat). */
function nthWeekday(year: number, month: number, weekday: number, n: number): number {
  const first = new Date(year, month, 1).getDay()
  const offset = (weekday - first + 7) % 7
  return 1 + offset + (n - 1) * 7
}

/** Day-of-month for the last given weekday of a month. */
function lastWeekday(year: number, month: number, weekday: number): number {
  const daysInMonth = new Date(year, month + 1, 0).getDate()
  const last = new Date(year, month, daysInMonth).getDay()
  return daysInMonth - ((last - weekday + 7) % 7)
}

/** Easter Sunday for a year (Anonymous Gregorian "computus"). Returns 0-based month + day. */
function easter(year: number): { month: number; day: number } {
  const a = year % 19
  const b = Math.floor(year / 100)
  const c = year % 100
  const d = Math.floor(b / 4)
  const e = b % 4
  const f = Math.floor((b + 8) / 25)
  const g = Math.floor((b - f + 1) / 3)
  const h = (19 * a + b - d - g + 15) % 30
  const i = Math.floor(c / 4)
  const k = c % 4
  const l = (32 + 2 * e + 2 * i - h - k) % 7
  const m = Math.floor((a + 11 * h + 22 * l) / 451)
  const month = Math.floor((h + l - 7 * m + 114) / 31) // 3 = March, 4 = April
  const day = ((h + l - 7 * m + 114) % 31) + 1
  return { month: month - 1, day }
}

/** Whether a date falls on a recognized US holiday (local calendar day). */
export function isHoliday(date: Date): boolean {
  if (Number.isNaN(date.getTime())) return false
  const y = date.getFullYear()
  const m = date.getMonth() // 0 = Jan
  const d = date.getDate()

  // Fixed-date holidays & observances: [month, day].
  const fixed: [number, number][] = [
    [0, 1], // New Year's Day
    [1, 14], // Valentine's Day
    [2, 17], // St. Patrick's Day
    [5, 19], // Juneteenth
    [6, 4], // Independence Day
    [9, 31], // Halloween
    [10, 11], // Veterans Day
    [11, 24], // Christmas Eve
    [11, 25], // Christmas Day
    [11, 31], // New Year's Eve
  ]
  for (const [fm, fd] of fixed) if (m === fm && d === fd) return true

  // Floating holidays.
  if (m === 0 && d === nthWeekday(y, 0, 1, 3)) return true // MLK Day — 3rd Mon of Jan
  if (m === 1 && d === nthWeekday(y, 1, 1, 3)) return true // Presidents' Day — 3rd Mon of Feb
  if (m === 4 && d === lastWeekday(y, 4, 1)) return true // Memorial Day — last Mon of May
  if (m === 8 && d === nthWeekday(y, 8, 1, 1)) return true // Labor Day — 1st Mon of Sep
  if (m === 9 && d === nthWeekday(y, 9, 1, 2)) return true // Columbus/Indigenous Peoples' Day — 2nd Mon of Oct
  if (m === 10 && d === nthWeekday(y, 10, 4, 4)) return true // Thanksgiving — 4th Thu of Nov

  // Easter Sunday.
  const e = easter(y)
  if (m === e.month && d === e.day) return true

  return false
}
