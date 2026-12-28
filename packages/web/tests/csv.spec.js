import { describe, it, expect } from 'vitest'
import { readCSV, buildCSV } from '@/utils/csv'

const parseCSVText = (text) => readCSV(text).rows

describe('csv utils', () => {
  it('parses simple comma CSV', () => {
    const text = 'date,y\n2025-01-01,1\n2025-01-02,2\n'
    const rows = parseCSVText(text)
    expect(rows.length).toBe(2)
    expect(rows[0]).toEqual({ date: '2025-01-01', y: 1 })
  })
  it('detects colon delimiter and normalizes numbers', () => {
    const text = '2025-01-01:1,234\n2025-01-02: 3 210\n'
    const rows = parseCSVText(text)
    expect(rows[0].y).toBe(1234)
    expect(rows[1].y).toBe(3210)
  })
  it('builds CSV string', () => {
    const csv = buildCSV([{ date: '2025-01-01', y: 7 }])
    expect(csv).toContain('date,y')
    expect(csv).toContain('2025-01-01,7')
  })
})

describe('CSV import: dates and lines it used to misread (#214)', () => {
  const dates = (...list) => readCSV(list.map((d, i) => `"${d}",${i + 1}`).join('\n')).rows.map((r) => r.date)

  it.each([
    ['January 5, 2027', '2027-01-05'],
    ['5 November 2026', '2026-11-05'],
    ['Sept 9 2026', '2026-09-09'],
    ['9 Dec. 2026', '2026-12-09'],
    ['May 1 2026', '2026-05-01'],
  ])('reads %s', (written, date) => expect(dates(written)).toEqual([date]))

  it.each(['2026-02-31', '2026-13-01', '5 Foo 2026', '30 February 2026', '31/04/2026', '1/1/202'])(
    'skips %s, which is no date',
    (written) => {
      expect(readCSV(`2026-12-01,5\n${written},6`)).toMatchObject({ rows: [{ y: 5 }], skipped: [2] })
    },
  )

  it('settles day or month first once for the whole file', () => {
    expect(dates('11/12/2026', '13/12/2026')).toEqual(['2026-12-11', '2026-12-13'])
    expect(dates('11/12/2026', '12/13/2026')).toEqual(['2026-11-12', '2026-12-13'])
    expect(() => dates('13/12/2026', '12/13/2026')).toThrow('Nothing was imported. Some dates have the day first')
  })

  it('asks when nothing in the file tells', () => {
    const file = '2026-12-01,1\n11/12/2026,5'
    expect(readCSV(file)).toEqual({ ambiguous: '11/12/2026' })
    expect(readCSV(file, 'day').rows[1].date).toBe('2026-12-11')
    expect(readCSV(file, 'month').rows[1].date).toBe('2026-11-12')
    expect(readCSV('11/11/2026,5').rows).toEqual([{ date: '2026-11-11', y: 5 }])
  })

  it('skips a blank score instead of saving 0', () => {
    expect(readCSV('date,y\n2026-12-01,5\n2026-12-02,\n2026-12-03,0')).toMatchObject({
      rows: [{ y: 5 }, { y: 0 }],
      skipped: [3],
    })
  })

  it('stops at numbers split or shortened by their separators', () => {
    expect(() => readCSV('2026-12-01,132,500')).toThrow('Check line 1.')
    expect(() => readCSV('2026-12-01,132.500')).toThrow('Check line 1.')
    expect(readCSV('date,fans,wins\n2026-12-01,132,500').rows).toEqual([{ date: '2026-12-01', y: 132 }])
    expect(readCSV('2026-12-01,"132,500"').rows).toEqual([{ date: '2026-12-01', y: 132500 }])
  })

  it("doesn't count a header, comments or empty lines as skipped", () => {
    expect(readCSV('Tag;Punkte\n\n# mine\n2026-12-01;5\n')).toMatchObject({ rows: [{ y: 5 }], skipped: [] })
  })

  it('an empty file has nothing', () => expect(readCSV('')).toEqual({ rows: [], skipped: [] }))
})
