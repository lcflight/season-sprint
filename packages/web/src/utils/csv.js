// CSV utilities: import/export points [ { date: 'YYYY-MM-DD', y: number } ]
// Pure functions, no DOM. Returns normalized data.
import { parseDateLocal, isValidDateStr, formatDate } from './date'
import { isScore } from './score'

export function detectDelimiter(lines) {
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

export function splitCSVLine(s, delim) {
  const out = []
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
const EUROPEAN_NUMBER = /,\d\d?$|^\d{1,3}\.000$/

/**
 * The rows with a date and a number. Throws, naming the lines, when a number can't
 * be saved as a score: changing or leaving out one of them would go unnoticed.
 */
export function parseCSVText(text) {
  let t = text || ''
  if (t.charCodeAt(0) === 0xfeff) t = t.slice(1) // strip BOM
  const rawLines = t.split(/\r?\n/)
  const lines = rawLines
    .map((l, i) => ({ text: l.trim(), number: i + 1 }))
    .filter((l) => l.text.length > 0 && !l.text.startsWith('#'))
  if (lines.length === 0) return []
  const delim = detectDelimiter(lines.map((l) => l.text))

  const out = []
  const unusable = []
  for (let i = 0; i < lines.length; i++) {
    const fields = splitCSVLine(lines[i].text, delim)
    if (fields.length < 2) continue
    let [dstr, ystr] = fields
    if (dstr.startsWith('"') && dstr.endsWith('"')) dstr = dstr.slice(1, -1)
    if (ystr.startsWith('"') && ystr.endsWith('"')) ystr = ystr.slice(1, -1)
    const lower = dstr.toLowerCase()
    if (i === 0 && (lower.includes('date') || ystr.toLowerCase().includes('y'))) continue
    if (!isValidDateStr(dstr)) continue
    const yClean = ystr.replace(/[\s,]/g, '')
    const yNum = Number(yClean)
    if (yClean === '' || isNaN(yNum)) continue
    if (isScore(yNum) && !EUROPEAN_NUMBER.test(ystr)) out.push({ date: formatDate(parseDateLocal(dstr)), y: yNum })
    else unusable.push(lines[i].number)
  }
  if (unusable.length) {
    const more = unusable.length > 5 ? ` and ${unusable.length - 5} more` : ''
    throw new Error(
      'Nothing was imported. Points must be whole numbers, 0 or more. ' +
        `Check line${unusable.length > 1 ? 's' : ''} ${unusable.slice(0, 5).join(', ')}${more}.`,
    )
  }
  return out
}

export function buildCSV(points) {
  const header = 'date,y\n'
  const rows = points.map((p) => `${p.date},${p.y}`).join('\n')
  return header + rows + '\n'
}
