// CSV utilities: import/export points [ { date: 'YYYY-MM-DD', y: number } ]
// Pure functions, no DOM. Returns normalized data.
import { dateOrder, parseFlexibleDate, formatDate, type DateOrder } from './date'
import type { Point } from './types'
import { isScore } from './score'

export function detectDelimiter(lines: string[]): string {
  const sample = lines.slice(0, Math.min(5, lines.length))
  const delims = [',', ';', '\t', ':']
  let delim = ','
  let best = -1
  for (const d of delims) {
    const score = sample.reduce((acc, s) => acc + (s.split(d).length - 1), 0)
    if (score > best) {
      best = score
      delim = d
    }
  }
  return delim
}

export function splitCSVLine(s: string, delim: string): string[] {
  const out: string[] = []
  let cur = ''
  let inQuotes = false
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]
    if (ch === '"') {
      if (inQuotes && s[i + 1] === '"') {
        cur += '"'
        i++
        continue
      }
      inQuotes = !inQuotes
      continue
    }
    if (!inQuotes && ch === delim) {
      out.push(cur)
      cur = ''
    } else {
      cur += ch
    }
  }
  out.push(cur)
  return out.map((x) => x.trim())
}

// "5,5" and "69.000" (European for 69,000) would be read as 55 and 69.
const EUROPEAN_NUMBER = /,\d\d?$|^\d{1,3}(\.\d{3})+$/

/**
 * The rows with a date and a number, and the numbers of the lines that have none.
 * Throws, naming the lines, when a number can't be saved as a score: changing or
 * leaving out one of them would go unnoticed.
 *
 * If nothing in the file tells the day from the month in dates like 11/12/2026, the
 * answer is only { ambiguous }, such a date. Ask, and call again with `order`.
 */
export function readCSV(text: string, order?: DateOrder): { rows: Point[]; skipped: number[] } | { ambiguous: string } {
  let t = text || ''
  if (t.charCodeAt(0) === 0xfeff) t = t.slice(1) // strip BOM
  const rawLines = t.split(/\r?\n/)
  const lines = rawLines
    .map((l, i) => ({ text: l.trim(), number: i + 1 }))
    .filter((l) => l.text.length > 0 && !l.text.startsWith('#'))
  const delim = detectDelimiter(lines.map((l) => l.text))
  const table = lines.map((l) => ({ number: l.number, fields: splitCSVLine(l.text, delim) }))

  const found = dateOrder(table.map((l) => l.fields[0]))
  if (found === 'mixed') {
    throw new Error(
      'Nothing was imported. Some dates have the day first and others the month. Write them all as YYYY-MM-DD.',
    )
  }
  if (found === 'unknown' && !order) {
    // 11/11/2026 is the same day either way.
    const day = (s: string, first: DateOrder) => parseFlexibleDate(s, first).getTime()
    const ambiguous = table.map((l) => l.fields[0]).find((s) => dateOrder([s]) && day(s, 'day') !== day(s, 'month'))
    if (ambiguous) return { ambiguous }
  }
  const dayOrMonth = found === 'unknown' ? order : found
  const rows: Point[] = []
  const skipped: number[] = []
  const unusable: number[] = []
  let columns = 2
  table.forEach(({ number, fields }, i) => {
    const [dstr, ystr = ''] = fields
    const day = parseFlexibleDate(dstr, dayOrMonth)
    const isDate = !isNaN(day.getTime())
    const yClean = ystr.replace(/[\s,]/g, '')
    const yNum = Number(yClean)
    const isNumber = yClean !== '' && !isNaN(yNum)
    if (i === 0 && !isDate && !isNumber) {
      columns = fields.length // the header
      return
    }
    if (!isDate || !isNumber) return void skipped.push(number)
    // 132,500 without quotes is two fields, unless there really is a third column.
    const isSplit = delim === ',' && columns < 3 && /^\d{1,3}$/.test(ystr) && /^\d{3}$/.test(fields[2] ?? '')
    if (!isScore(yNum) || EUROPEAN_NUMBER.test(ystr) || isSplit) return void unusable.push(number)
    rows.push({ date: formatDate(day), y: yNum })
  })
  if (unusable.length) {
    throw new Error(`Nothing was imported. Points must be whole numbers, 0 or more. Check ${listLines(unusable)}.`)
  }
  return { rows, skipped }
}

/** "line 4", "lines 4, 7", "lines 1, 2, 3, 4, 5 and 3 more" */
export function listLines(numbers: number[]): string {
  const more = numbers.length > 5 ? ` and ${numbers.length - 5} more` : ''
  return `line${numbers.length > 1 ? 's' : ''} ${numbers.slice(0, 5).join(', ')}${more}`
}

export function buildCSV(points: Point[]): string {
  const header = 'date,y\n'
  const rows = points.map((p) => `${p.date},${p.y}`).join('\n')
  return header + rows + '\n'
}
