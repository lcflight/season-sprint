// A score is a whole number, 0 or more. An empty box isn't a 0.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { start } from './helpers/component'
import SetPointsCard from '@/components/SetPointsCard.vue'
import OnboardingPrompt from '@/components/OnboardingPrompt.vue'
import AppAddSheet from '@/components/AppAddSheet.vue'
import ImportModal from '@/components/modals/ImportModal.vue'
import { buildCSV, readCSV } from '@/utils/csv'
import { isScore } from '@/utils/score'

const WHOLE = 'Enter a whole number, 0 or more.'
const TOO_BIG = 'That number is too big.'

it('knows a score', () => {
  for (const ok of [0, 1, 444000, 2147483647]) expect(isScore(ok)).toBe(true)
  for (const no of ['', null, undefined, '5', NaN, Infinity, 5.5, -1, 2147483648]) expect(isScore(no)).toBe(false)
})

describe('Set points, for a plain total', () => {
  it('starts empty and saves nothing until a number is typed', async () => {
    const { vm, emitted, html } = start(SetPointsCard, { total: 21000 })
    expect(await html()).toContain('placeholder="21000"')
    expect(await html()).toMatch(/<button[^>]* disabled[^>]*>Add for today/)
    vm.submit()
    vm.useCustomDate = true
    vm.submit()
    expect(emitted).toEqual([])
  })

  it('takes a typed 0, then is empty again', () => {
    const { vm, emitted } = start(SetPointsCard)
    vm.customY = 0
    vm.submit()
    vm.submit()
    expect(emitted).toEqual([['add-today', { y: 0 }]])
    expect(vm.customY).toBe('')
  })

  it.each([
    [5.5, WHOLE],
    [-1, WHOLE],
    [2147483648, TOO_BIG],
  ])('says why it does not take %d', async (value, reason) => {
    const { vm, emitted, html } = start(SetPointsCard)
    expect(await html()).not.toContain('cp-error')
    vm.customY = value
    expect(await html()).toContain(reason)
    vm.submit()
    expect(emitted).toEqual([])
  })
})

it('Set fans: an empty box saves nothing, 0 does', () => {
  const { vm, emitted } = start(SetPointsCard, { fans: true, total: 119000 })
  vm.submit()
  vm.fansInRank = 5.5
  vm.submit()
  expect(emitted).toEqual([])
  vm.fansInRank = 0
  vm.submit()
  expect(emitted).toEqual([['add-today', { y: 110000 }]])
})

it('phone add sheet: an empty entry saves nothing, 0 does', () => {
  const { vm, emitted } = start(AppAddSheet, { unit: 'RS', total: 21000, today: '2026-12-26' })
  vm.save()
  vm.press('5')
  vm.erase()
  vm.save()
  expect(emitted).toEqual([])
  vm.press('0')
  vm.save()
  expect(emitted).toEqual([['save', { date: '2026-12-26', y: 0 }]])
})

describe('welcome prompt', () => {
  const open = () => start(OnboardingPrompt, { modes: ['world-tour', 'ranked'] })

  it('leaves out a mode that was left empty', () => {
    const { vm, emitted } = open()
    vm.onSave()
    vm.worldTour = 1250
    vm.worldTourRequired = 6000
    vm.onSave()
    expect(emitted).toEqual([['save', { 'world-tour': 7250 }]])
  })

  it('takes a ranked score, 0 too', () => {
    const { vm, emitted } = open()
    vm.ranked = 18000
    vm.onSave()
    vm.ranked = 0
    vm.onSave()
    expect(emitted).toEqual([
      ['save', { ranked: 18000 }],
      ['save', { ranked: 0 }],
    ])
  })

  it.each([
    [-500.5, WHOLE],
    [18000.5, WHOLE],
    [99999999999, TOO_BIG],
  ])('waits for a better ranked score than %d, instead of saving only the other mode', async (value, reason) => {
    const { vm, emitted, html } = open()
    vm.worldTour = 1250
    vm.worldTourRequired = 6000
    vm.ranked = value
    expect(vm.canSave).toBe(false)
    expect(await html()).toContain(reason)
    vm.onSave()
    expect(emitted).toEqual([])
  })
})

const parseCSVText = (text) => readCSV(text).rows

describe('CSV import', () => {
  const RANGE = 'Nothing was imported. Points must be whole numbers, 0 or more.'
  const oneScore = (y) => () => parseCSVText(`date,y\n2026-12-01,"${y}"\n`)

  it.each([
    ['0', 0],
    ['69000', 69000],
    ['69,000', 69000],
    ['1,50,000', 150000],
    ['69 000', 69000],
    ['5.0', 5],
    ['15,000.00', 15000],
    ['2147483647', 2147483647],
  ])('still reads %s', (text, y) => {
    expect(oneScore(text)()).toEqual([{ date: '2026-12-01', y }])
  })

  it.each(['5.5', '5,5', '69.000', '132.500', '-5', '2147483648', '1e999'])('does not change %s', (text) => {
    expect(oneScore(text)).toThrow(`${RANGE} Check line 2.`)
  })

  it('names the lines as a text editor numbers them', () => {
    const file = '# my scores\n\ndate,y\n2026-12-01,5.5\n2026-12-02,7\n\n2026-12-03,-1\n'
    expect(() => parseCSVText(file)).toThrow(`${RANGE} Check lines 4, 7.`)
    const many = Array.from({ length: 8 }, (_, i) => `2026-12-0${i + 1},0.5`).join('\r\n')
    expect(() => parseCSVText(many)).toThrow('Check lines 1, 2, 3, 4, 5 and 3 more.')
  })

  it('skips a day without a score, as it does other rows it cannot read', () => {
    const file = 'date,y\n2026-12-01,\n2026-12-02,7\n2026-12-03,none\nnot a date,5.5\n'
    expect(parseCSVText(file)).toEqual([{ date: '2026-12-02', y: 7 }])
  })

  it("reads the app's own export", () => {
    const points = [
      { date: '2026-12-01', y: 0 },
      { date: '2026-12-25', y: 444000 },
    ]
    expect(parseCSVText(buildCSV(points))).toEqual(points)
  })

  describe('window', () => {
    beforeEach(() =>
      vi.stubGlobal(
        'FileReader',
        class {
          readAsText(file) {
            this.result = file.text
            this.onload()
          }
        },
      ),
    )
    afterEach(() => vi.unstubAllGlobals())

    it('imports nothing from a file with a decimal, says so, and takes the corrected file', async () => {
      const { vm, emitted, html } = start(ImportModal)
      const box = { files: [{ text: '2026-12-01,5\n2026-12-02,5.5\n' }], value: 'scores.csv' }
      vm.onFilePick({ target: box })
      expect(emitted).toEqual([])
      expect(await html()).toContain(`role="alert"`)
      expect(vm.importError).toBe(`${RANGE} Check line 2.`)
      // A browser reports the same file again only if the box was cleared.
      expect(box.value).toBe('')
      box.files = [{ text: '2026-12-01,5\n2026-12-02,6\n' }]
      vm.onFilePick({ target: box })
      expect(vm.importError).toBe('')
      expect(emitted.map(([event]) => event)).toEqual(['import-data'])
    })

    it('has an example that can be imported', async () => {
      const example = (await start(ImportModal).html()).match(/<pre[^>]*>([^<]*)</)[1]
      expect(parseCSVText(example)).toHaveLength(3)
    })
  })
})
