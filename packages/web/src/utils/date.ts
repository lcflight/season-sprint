// Date utilities (pure) for local, date-only handling
// All functions assume date strings like YYYY-MM-DD unless parsing flexible formats.

/** Which comes first in dates like 11/12/2026. */
export type DateOrder = 'day' | 'month'

const MONTHS = 'january february march april may june july august september october november december'.split(' ')

/** 0-11 for a full or shortened name ("Sept", "Sep."), -1 if there is no such month. */
function monthNameToNum(name: string): number {
  const short = name.toLowerCase().replace(/\.$/, '')
  return MONTHS.findIndex((month) => month.startsWith(short))
}

/** That day in local time; an invalid date if it doesn't exist, like 31 February. */
function realDay(y: number, month: number, day: number): Date {
  const d = new Date(y, month, day)
  return d.getMonth() === month && d.getDate() === day ? d : new Date(NaN)
}

const NUMERIC_DATE = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/

/**
 * Whether dates like 11/12/2026 have the day first, going by all of them together:
 * 'day', 'month', 'mixed' if they contradict each other, 'unknown' if any could be
 * either, or null if there are none.
 */
export function dateOrder(strings: string[]): DateOrder | 'mixed' | 'unknown' | null {
  const dates = strings.map((s) => NUMERIC_DATE.exec(s.trim())).filter((m) => m !== null)
  const dayFirst = dates.some((m) => +m[1] > 12)
  const monthFirst = dates.some((m) => +m[2] > 12)
  if (dayFirst && monthFirst) return 'mixed'
  if (dayFirst || monthFirst) return dayFirst ? 'day' : 'month'
  return dates.length ? 'unknown' : null
}

/** `order` ('day' or 'month') settles dates like 11/12/2026, which are month-first otherwise. */
export function parseFlexibleDate(str: unknown, order?: DateOrder | null): Date {
  if (str instanceof Date) return new Date(str.getFullYear(), str.getMonth(), str.getDate())
  if (typeof str !== 'string') return new Date(NaN)
  const s = str.trim()
  // 1) YYYY-MM-DD or YYYY/MM/DD or YYYY.MM.DD
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/)
  if (m) {
    const y = +m[1],
      mo = +m[2],
      da = +m[3]
    return realDay(y, mo - 1, da)
  }
  // 2) DD-MM-YYYY or MM-DD-YYYY (disambiguate by values)
  m = s.match(NUMERIC_DATE)
  if (m) {
    const a = +m[1],
      b = +m[2]
    let y = +m[3]
    if (y < 100) y += 2000
    // if a > 12, it's definitely day-first
    // else it's month-first, or ambiguous: default to month-first
    let mo: number, da: number
    if (order === 'day' || (order !== 'month' && a > 12)) {
      da = a
      mo = b
    } else {
      mo = a
      da = b
    }
    return realDay(y, mo - 1, da)
  }
  // 3) 'DD Mon YYYY' or 'Mon DD YYYY' (comma optional)
  m = s.match(/^(\d{1,2})\s+([A-Za-z]{3,}\.?)\s*,?\s*(\d{4})$/)
  if (m) {
    const da = +m[1],
      mo = monthNameToNum(m[2]),
      y = +m[3]
    return realDay(y, mo, da)
  }
  m = s.match(/^([A-Za-z]{3,}\.?)\s+(\d{1,2}),?\s*(\d{4})$/)
  if (m) {
    const mo = monthNameToNum(m[1]),
      da = +m[2],
      y = +m[3]
    return realDay(y, mo, da)
  }
  return new Date(NaN)
}

export function parseDateLocal(str: unknown): Date {
  const d = parseFlexibleDate(str)
  if (isNaN(d.getTime())) return d
  return new Date(d.getFullYear(), d.getMonth(), d.getDate())
}

export function isValidDateStr(str: unknown): boolean {
  const d = parseFlexibleDate(str)
  return !isNaN(d.getTime())
}

// The website compares the same few hundred days over and over: midnight of each, by its text.
const midnights = new Map<string, { at: Date; day: number }>()
const MOST_DAYS = 5000

/** Midnight of that day; NaN if it isn't one. */
export function dateToMs(d: unknown): number {
  if (typeof d === 'string') {
    const known = midnights.get(d)
    // It no longer is midnight there if the device's time zone has changed since.
    if (known && known.at.getHours() === 0 && known.at.getMinutes() === 0 && known.at.getDate() === known.day) {
      return known.at.getTime()
    }
    const at = parseDateLocal(d)
    if (!isNaN(at.getTime())) {
      if (midnights.size >= MOST_DAYS) midnights.clear()
      midnights.set(d, { at, day: at.getDate() })
    }
    return at.getTime()
  }
  if (d instanceof Date) return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  return NaN
}

export function formatDate(d: Date): string {
  const y = d.getFullYear()
  const m = (d.getMonth() + 1).toString().padStart(2, '0')
  const da = d.getDate().toString().padStart(2, '0')
  return `${y}-${m}-${da}`
}

// Days are plain YYYY-MM-DD, so they're formatted in UTC to avoid shifting one.
const dayFormat = new Intl.DateTimeFormat(undefined, {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC',
})
/** "Sun, Dec 20, 2026", the way this device writes dates. */
export function dayLabel(day: string): string {
  const d = new Date(`${day}T00:00:00Z`)
  return Number.isNaN(d.getTime()) ? day : dayFormat.format(d)
}

export function msToDateInput(ms: number): string {
  return formatDate(new Date(ms))
}

/**
 * The date in a server timestamp ("2026-10-20T00:00:00.000Z" is 2026-10-20). The
 * server's dates are days, not moments: in local time that one is still the
 * evening of the 19th in the US. '' if it isn't a date.
 */
export function serverDay(iso: string): string {
  const d = new Date(iso)
  return isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10)
}

export function addDays(d: string | Date, n: number): Date {
  const dt = typeof d === 'string' ? parseDateLocal(d) : new Date(d.getFullYear(), d.getMonth(), d.getDate())
  dt.setDate(dt.getDate() + n)
  return dt
}

export function clamp(n: number, min: number, max: number): number {
  return Math.min(Math.max(n, min), max)
}
