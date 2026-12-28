// The forms that take or change a score: what they accept and what they send.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { start } from './helpers/component'
import SetPointsCard from '@/components/SetPointsCard.vue'
import AppAddSheet from '@/components/AppAddSheet.vue'
import AppPointsList from '@/components/AppPointsList.vue'
import GoalControls from '@/components/GoalControls.vue'
import PointsModal from '@/components/modals/PointsModal.vue'
import ImportModal from '@/components/modals/ImportModal.vue'

const TOTAL = 119000 // Gold 3, 9,000 / 22,000
const GOLD_3 = 10

describe('SetPointsCard (computer)', () => {
  it('turns the badge and its fans into the season total', () => {
    const { vm, emitted } = start(SetPointsCard, { fans: true, total: TOTAL })
    expect([vm.badge, vm.needed, vm.value]).toEqual([GOLD_3, 22000, null])
    vm.submit() // nothing typed yet
    vm.badge = GOLD_3 + 1
    vm.fansInRank = 500
    expect(vm.hint).toBe('= 132,500 fans this season')
    vm.submit()
    expect(emitted).toEqual([['add-today', { y: 132500 }]])
    expect([vm.fansInRank, vm.badge]).toEqual(['', GOLD_3]) // back to the saved badge
  })

  it('sends another day with its date', () => {
    const { vm, emitted } = start(SetPointsCard, { fans: true, total: TOTAL })
    vm.useCustomDate = true
    vm.fansInRank = 0
    vm.customDate = ''
    vm.submit()
    vm.customDate = '2026-12-15'
    vm.submit()
    expect(emitted).toEqual([['add-at-date', { date: '2026-12-15', y: 110000 }]])
  })

  it('explains a number that does not fit the badge', () => {
    const { vm, emitted } = start(SetPointsCard, { fans: true, total: TOTAL })
    vm.fansInRank = 22001
    expect(vm.hint).toContain('Gold 3 only needs 22,000')
    vm.submit()
    vm.fansInRank = 8000
    expect(vm.hint).toContain('below your saved total')
    vm.badge = 24
    expect(vm.hint).toContain('enter 444,000')
    vm.fansInRank = 444000
    expect(vm.value).toBe(444000)
    expect(emitted).toEqual([])
  })

  it('takes only days of this season, up to today', async () => {
    const { vm, emitted, html } = start(SetPointsCard, { minDate: '2026-10-20' })
    vm.customY = 5
    vm.useCustomDate = true
    vm.customDate = '2026-10-19'
    expect(await html()).toContain('before this season started')
    vm.submit()
    vm.customDate = '9999-01-01'
    expect(await html()).toContain('come yet')
    vm.submit()
    expect(emitted).toEqual([])
    vm.customDate = '2026-10-20'
    vm.submit()
    expect(emitted).toEqual([['add-at-date', { date: '2026-10-20', y: 5 }]])
  })

  it('takes the plain total in Ranked', () => {
    const { vm, emitted } = start(SetPointsCard)
    vm.customY = ''
    vm.submit()
    vm.customY = 22600
    vm.submit()
    expect(emitted).toEqual([['add-today', { y: 22600 }]])
  })
})

describe('AppAddSheet (phone keypad)', () => {
  const open = (props) =>
    start(AppAddSheet, { fans: true, unit: 'fans', total: TOTAL, startOfToday: TOTAL, today: '2026-12-26', ...props })
  const type = (vm, digits) => [...digits].forEach(vm.press)

  it("saves today's score", () => {
    const { vm, emitted } = open()
    vm.save() // nothing typed yet
    vm.badge++
    type(vm, '5000')
    vm.erase()
    expect(vm.note).toBe('= 132,500 this season, +13,500 today')
    vm.save()
    expect(emitted).toEqual([['save', { date: '2026-12-26', y: 132500 }]])
  })

  it('drops leading zeros and stops at six digits', () => {
    const { vm } = open()
    type(vm, '0071234567')
    expect(vm.entry).toBe('712345')
  })

  it('does not save a number that does not fit the badge', () => {
    const { vm, emitted } = open()
    type(vm, '22001')
    expect(vm.note).toContain('Gold 3 only needs 22,000')
    vm.save()
    expect(emitted).toEqual([])
    vm.badge = 24
    expect(vm.note).toContain('enter 444,000')
  })

  it('asks about a total below yesterday, but not for an earlier day', () => {
    const { vm } = open()
    type(vm, '8000')
    expect(vm.note).toContain("below yesterday's total")
    vm.date = '2026-12-20'
    expect(vm.note).toBe('= 118,000 fans this season')
  })

  it('takes the plain total in Ranked, where a loss is normal', () => {
    const { vm, emitted } = open({ fans: false, unit: 'RS', total: 21000, startOfToday: 21000 })
    type(vm, '20900')
    expect(vm.note).toBe('= 20,900 this season, -100 today')
    vm.save()
    expect(emitted).toEqual([['save', { date: '2026-12-26', y: 20900 }]])
  })

  it('takes only days of this season, up to today', () => {
    const { vm, emitted } = open({ minDate: '2026-10-20' })
    type(vm, '9500')
    for (const date of ['2026-12-27', '2026-10-19']) {
      vm.date = date
      expect(vm.note).toMatch(/come yet|before this season/)
      vm.save()
    }
    expect(emitted).toEqual([])
  })

  it('works with a keyboard', () => {
    const { vm, emitted } = open()
    for (const key of ['1', '2', 'Backspace', 'a']) vm.onKey({ key })
    vm.onKey({ key: '9', target: { tagName: 'INPUT' } }) // typing in the date
    expect(vm.entry).toBe('1')
    vm.onKey({ key: 'Escape' })
    expect(emitted).toEqual([['close']])
  })
})

describe('the lists of saved scores', () => {
  // Kept in the order they were added; both lists show the newest first.
  const points = [
    { date: '2026-12-25', y: 119000 },
    { date: '2026-11-20', y: 69000 },
    { date: '2026-12-05', y: 98000 },
  ]
  const props = { points, sortedPointsReverse: [points[0], points[2], points[1]] }

  it('computer: edits the right score', () => {
    const { vm, emitted } = start(PointsModal, props)
    vm.openEdit(vm.getOriginalIndex(points[2]))
    expect([vm.editDate, vm.editY]).toEqual(['2026-12-05', 98000])
    vm.editDate = ''
    vm.onSaveEdit(2)
    expect(emitted).toEqual([])
    vm.editDate = '2026-12-05'
    vm.editY = 99000
    vm.onSaveEdit(2)
    expect(emitted).toEqual([['save-edit', { index: 2, date: '2026-12-05', y: 99000 }]])
    expect(vm.editing).toBe('')
    vm.openEdit(0)
    vm.cancelEdit()
    expect(vm.editing).toBe('')
  })

  it('computer: a past season has no edit or remove', async () => {
    expect(await start(PointsModal, props).html()).toContain('remove')
    expect(await start(PointsModal, { ...props, readOnly: true }).html()).not.toMatch(/edit|remove/)
  })

  it('phone: edits and deletes the right score', () => {
    const { vm, emitted } = start(AppPointsList, props)
    vm.open(points[2])
    vm.editY = ''
    vm.save(points[2])
    expect(emitted).toEqual([])
    vm.editY = 99000
    vm.save(points[2])
    vm.open(points[1])
    vm.remove(points[1])
    expect(emitted).toEqual([
      ['save-edit', { index: 2, date: '2026-12-05', y: 99000 }],
      ['remove-point', 1],
    ])
    expect(vm.editing).toBe('')
  })
})

describe('ImportModal', () => {
  beforeEach(() =>
    vi.stubGlobal(
      'FileReader',
      class {
        readAsText(file) {
          this.result = file.text
          file.broken ? this.onerror() : this.onload()
        }
      },
    ),
  )
  afterEach(() => vi.unstubAllGlobals())
  const text = 'date,y\n2026-10-28,15000\n11/20/2026,"69,000"\nnot a date,5\n2026-12-05,69000\n'
  const rows = [
    { date: '2026-10-28', y: 15000 },
    { date: '2026-11-20', y: 69000 },
    { date: '2026-12-05', y: 69000 },
  ]

  it('sends the usable rows of a picked or dropped file, then says what it did', async () => {
    const { vm, emitted, html } = start(ImportModal)
    vm.onFilePick({ target: { files: [{ text }] } })
    vm.onDropCSV({ dataTransfer: { files: [{ text }] } })
    expect(emitted).toEqual([
      ['import-data', rows],
      ['import-data', rows],
    ])
    expect(await html()).toMatch(/3 scores imported, 1 line skipped.*no real date, on line 4\./s)
  })

  it('asks which day it is before importing dates that can be read two ways', async () => {
    const { vm, emitted, html } = start(ImportModal)
    vm.onFilePick({ target: { files: [{ text: '11/12/2026,5\n' }] } })
    expect(emitted).toEqual([])
    expect(await html()).toMatch(/Which date is 11\/12\/2026\?.*December.*November/s)
    vm.importText(vm.question.text, 'day')
    expect(emitted).toEqual([['import-data', [{ date: '2026-12-11', y: 5 }]]])
    expect(await html()).toContain('1 score imported.')
  })

  it('can leave out repeats of the same score', () => {
    const { vm, emitted } = start(ImportModal, { simplifyImport: true })
    vm.onFilePick({ target: { files: [{ text }] } })
    expect(emitted[0]).toEqual(['import-data', rows.slice(0, 2)])
  })

  it('stays open and says why when nothing is usable', () => {
    const { vm, emitted } = start(ImportModal)
    vm.onFilePick({ target: { files: [] } })
    expect(vm.importError).toBe('')
    vm.onFilePick({ target: { files: [{ text: 'hello\n' }] } })
    expect(vm.importError).toContain('No valid rows found')
    vm.onFilePick({ target: { files: [{ broken: true }] } })
    expect(vm.importError).toBe('Unable to read file.')
    expect(emitted).toEqual([])
  })
})

describe('GoalControls', () => {
  const goalOptions = [
    { badge: 'Gold 2', points: 132000 },
    { badge: 'Gold 1', points: 156000 },
  ]

  it('lists the highest rank first but sends its place in the table', () => {
    const { vm, emitted } = start(GoalControls, { goalOptions })
    expect(vm.reversedGoalOptions.map((o) => [o.badge, o.originalIndex])).toEqual([
      ['Gold 1', 1],
      ['Gold 2', 0],
    ])
    vm.onSelectChange({ target: { value: '1' } })
    vm.onNumericInput({ target: { value: '500' } })
    expect(emitted).toEqual([
      ['select-goal', 1],
      ['set-goal-win-points', 500],
    ])
  })

  it('knows when the goal is reached and what the game shows', () => {
    const props = {
      goalOptions,
      selectedGoalIndex: 0,
      fans: true,
      rankInfo: { badge: 'Gold 3', currentFloor: 110000, nextTarget: 132000 },
    }
    const below = start(GoalControls, { ...props, currentWinPoints: 131999 }).vm
    expect([below.goalAchieved, below.readoutLabel]).toEqual([false, 'In game: 21,999 / 22,000'])
    expect(start(GoalControls, { ...props, currentWinPoints: 132000 }).vm.goalAchieved).toBe(true)
  })
})
