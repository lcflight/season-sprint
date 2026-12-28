// Editing a saved score while the list changes under the form: here, or on another
// device. Both lists, with real clicks, saving to a stand-in server.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, h, nextTick, reactive, ref } from 'vue'

const { account, live } = await vi.hoisted(async () => ({
  account: (await import('./helpers/account')).createAccount(),
  live: {},
}))
vi.mock('@/services/api', () => account.api)
vi.mock('@/services/liveUpdates', () => ({
  connectLiveUpdates: async (handlers) => Object.assign(live, handlers, { close() {} }),
}))
import { usePointsData } from '@/composables/usePointsData'
import { buildEarnedDays } from '@/utils/chart'
import BY_SEASON from '@/data/worldTourRanksBySeason.json'
import PointsModal from '@/components/modals/PointsModal.vue'
import AppPointsList from '@/components/AppPointsList.vue'
import { show } from './helpers/screen'

const day = (n) => `2026-12-${n}`
// Newest first, as the server sends them.
const SAVED = { [day(23)]: 400, [day(22)]: 300, [day(21)]: 200, [day(20)]: 100 }
const without = (n) => Object.fromEntries(Object.entries(SAVED).filter(([date]) => date !== day(n)))
let scope, page, data

beforeEach(async () => {
  account.reset()
  account.give(SAVED)
  vi.stubGlobal('document', { readyState: 'complete' })
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  scope = effectScope()
  data = scope.run(() =>
    usePointsData({
      isSeasonValid: ref(true),
      seasonStart: ref('2026-10-20'),
      seasonEnd: ref('2027-02-04'),
      autoSetSeasonFromImport: ref(false),
    }),
  )
  await data.loadPointsFromAPI()
  await vi.waitFor(() => expect(live.onDelete).toBeTypeOf('function'))
})
afterEach(() => {
  page.stop()
  scope.stop()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const words = (el) => el.text + el.children.map(words).join('')
const input = (type) => page.find((el) => el.tag === 'input' && el.attrs.type === type)
const button = (label, within) =>
  page.find((el) => el.tag === 'button' && words(el).trim().toLowerCase() === label, within)
const settle = () => new Promise((resolve) => setTimeout(resolve))
const type = async (kind, value) => {
  input(kind).attrs['onUpdate:modelValue'](value)
  await nextTick()
}
/** A change made on another device: the server has it, then this page hears of it. */
async function elsewhere(n, winPoints) {
  const record = account.records.find((r) => r.date.startsWith(day(n)))
  if (winPoints === undefined) {
    account.records = account.records.filter((r) => r !== record)
    live.onDelete({ id: record.id, mode: 'world-tour' })
  } else {
    record.winPoints = winPoints
    live.onUpsert({ ...record })
  }
  await nextTick()
}

const lists = [
  {
    name: 'computer',
    list: PointsModal,
    open: (n) => button('edit', row(n)).fire('click'),
    save: () => button('save').fire('click'),
  },
  {
    name: 'phone',
    list: AppPointsList,
    open: (n) => page.find((el) => el.tag === 'button', row(n)).fire('click'),
    save: () => page.find((el) => el.tag === 'form').fire('submit'),
  },
]
const row = (n) => page.find((el) => el.tag === 'ul').children.filter((el) => el.tag === 'li')[rowOf(n)]
const rowOf = (n) => data.sortedPointsReverse.value.findIndex((p) => p.date === day(n))

describe.each(lists)('editing a score ($name)', ({ list, ...form }) => {
  const open = async (n) => {
    form.open(n)
    await nextTick()
  }
  const save = async () => {
    form.save()
    await settle()
    expect(account.saved()).toEqual(Object.fromEntries(data.sortedPoints.value.map((p) => [p.date, p.y])))
  }

  beforeEach(() => {
    page = show({
      render: () =>
        h(list, {
          points: data.points,
          sortedPointsReverse: data.sortedPointsReverse.value,
          onSaveEdit: data.onSaveEdit,
          onRemovePoint: data.removePoint,
        }),
    })
  })

  it.each([20, 22, 23])('stays on its score when that of December %i is removed elsewhere', async (n) => {
    await open(21)
    await type('number', 250)
    await elsewhere(n)
    expect(input('date').value).toBe(day(21))
    await save()
    expect(account.saved()).toEqual({ ...without(n), [day(21)]: 250 })
  })

  it('stays on its score when another is added above it', async () => {
    await open(21)
    await type('number', 250)
    await data.addPointAtDate(day(24), 500)
    await nextTick()
    await type('date', day(19)) // and moves the right one
    await save()
    expect(account.saved()).toEqual({
      [day(19)]: 250,
      [day(20)]: 100,
      [day(22)]: 300,
      [day(23)]: 400,
      [day(24)]: 500,
    })
  })

  it('closes when its own score is removed elsewhere, and saves nothing', async () => {
    await open(21)
    await type('number', 250)
    await elsewhere(21)
    expect(input('number')).toBeUndefined()
    expect(account.saved()).toEqual(without(21))
    // Back again later: still closed, with what was typed forgotten.
    await data.addPointAtDate(day(21), 210)
    await nextTick()
    expect(input('number')).toBeUndefined()
  })

  it("follows its score's new value, so changing the date doesn't bring the old one back", async () => {
    await open(21)
    await elsewhere(21, 230)
    await type('date', day(19))
    await save()
    expect(account.saved()).toEqual({ [day(19)]: 230, [day(20)]: 100, [day(22)]: 300, [day(23)]: 400 })
  })

  it('keeps a number that was typed when the score changes elsewhere', async () => {
    await open(21)
    await type('number', 250)
    await elsewhere(21, 230)
    await save()
    expect(account.saved()).toEqual({ ...SAVED, [day(21)]: 250 })
  })

  it('has nothing to save while the box is empty, but takes 0', async () => {
    await open(21)
    await type('number', '')
    expect(button('save').attrs.disabled).toBe(true)
    form.save()
    await settle()
    expect(account.saved()).toEqual(SAVED)
    await type('number', 0)
    expect(button('save').attrs.disabled).toBe(false)
    await save()
    expect(account.saved()).toEqual({ ...SAVED, [day(21)]: 0 })
  })

  it.each([
    [5.5, 'Enter a whole number, 0 or more.'],
    [-1, 'Enter a whole number, 0 or more.'],
    [2147483648, 'That number is too big.'],
  ])('says why %d cannot be saved', async (value, reason) => {
    const alert = () => page.find((el) => el.attrs.role === 'alert')
    await open(21)
    expect(alert()).toBeUndefined()
    await type('number', value)
    expect(words(alert())).toBe(reason)
    expect(button('save').attrs.disabled).toBe(true)
    form.save()
    await settle()
    expect(account.saved()).toEqual(SAVED)
    await type('number', '')
    expect(alert()).toBeUndefined()
  })
})

it('stays on its score when another row is removed in the same window', async () => {
  page = show({
    render: () =>
      h(PointsModal, {
        points: data.points,
        sortedPointsReverse: data.sortedPointsReverse.value,
        onSaveEdit: data.onSaveEdit,
        onRemovePoint: data.removePoint,
      }),
  })
  button('edit', row(21)).fire('click')
  await nextTick()
  await type('number', 250)
  button('remove', row(23)).fire('click')
  await settle()
  button('save').fire('click')
  await settle()
  expect(account.saved()).toEqual({ [day(20)]: 100, [day(21)]: 250, [day(22)]: 300 })
})

describe.each(lists)('hiding a bar ($name)', ({ list, name, ...form }) => {
  const press = async (n, label) => {
    if (name === 'phone' && !page.find((el) => el.tag === 'form')) form.open(n)
    await nextTick()
    button(label, row(n)).fire('click')
    await settle()
  }
  const [HIDE, SHOW] =
    name === 'phone' ? ['leave out of points per day', 'show in points per day'] : ['hide bar', 'show bar']
  const barOf = (n) => account.records.find((r) => r.date.startsWith(day(n))).bar

  beforeEach(() => {
    page = show({
      render: () =>
        h(list, {
          points: data.points,
          sortedPointsReverse: data.sortedPointsReverse.value,
          earnedDays: buildEarnedDays(data.sortedPoints.value),
          barError: data.barError.value,
          onSaveEdit: data.onSaveEdit,
          onSetBar: data.onSetBar,
        }),
    })
  })

  it('saves it, and shows it again', async () => {
    await press(22, HIDE)
    expect(barOf(22)).toBe('hidden')
    await press(22, SHOW)
    expect(barOf(22)).toBe('shown')
    expect(account.saved()).toEqual(SAVED)
  })

  it('puts it back and says so when that fails', async () => {
    account.offline = true
    await press(22, HIDE)
    expect(barOf(22)).toBeUndefined()
    expect(button(HIDE, row(22))).toBeTruthy()
    expect(words(page.find((el) => el.attrs.role === 'alert'))).toContain("Couldn't save that")
  })

  it('keeps the choice when the score changes or moves to another day', async () => {
    await press(22, HIDE)
    await data.addPointAtDate(day(22), 310)
    expect(data.points.find((p) => p.date === day(22))).toEqual({ date: day(22), y: 310, bar: 'hidden' })
    await data.onSaveEdit({ index: data.points.findIndex((p) => p.date === day(22)), date: day(24), y: 500 })
    expect(barOf(24)).toBe('hidden')
  })

  it('follows a choice made on another device', async () => {
    const record = account.records.find((r) => r.date.startsWith(day(22)))
    live.onUpsert({ ...record, bar: 'hidden' })
    await nextTick()
    if (name === 'phone') form.open(22)
    await nextTick()
    expect(button(SHOW, row(22))).toBeTruthy()
  })
})

describe.each(lists)('scores as badges ($name)', ({ list, ...form }) => {
  const TABLE = { ...BY_SEASON['Season 12'] }
  const props = reactive({ readOnly: false })
  const choose = async (badge) => {
    const select = page.find((el) => el.attrs['aria-label'] === 'Badge')
    const options = TABLE.thresholds.map((t) => t.badge)
    select.fire('change', { target: { value: String(options.indexOf(badge) + 1) } }) // after Unranked
    await nextTick()
  }
  beforeEach(async () => {
    props.readOnly = false
    account.reset()
    account.give({ [day(20)]: 61000, [day(21)]: 119000 })
    await data.loadPointsFromAPI()
    page = show({
      render: () =>
        h(list, {
          ...props,
          points: data.points,
          sortedPointsReverse: data.sortedPointsReverse.value,
          table: TABLE,
          minDate: '2026-10-20',
          today: day(27),
          onSaveEdit: data.onSaveEdit,
        }),
    })
  })
  const open = async (n) => {
    form.open(n)
    await nextTick()
  }

  it('shows the badge and its points', () => {
    expect(words(row(21))).toMatch(/Gold 3\s*9,000 \/ 22,000/)
  })

  it('edits them the same way', async () => {
    await open(21)
    expect(input('number').attrs.modelValue ?? input('number').value).toBe(9000)
    await type('number', 9500)
    form.save()
    await settle()
    expect(account.saved()[day(21)]).toBe(119500)
    await open(21)
    await choose('Gold 2')
    await type('number', 500)
    form.save()
    await settle()
    expect(account.saved()).toEqual({ [day(20)]: 61000, [day(21)]: 132500 })
  })

  it("doesn't save a number the badge can't have, or a day outside the season", async () => {
    await open(21)
    await type('number', 22001)
    expect(words(page.find((el) => el.attrs.role === 'alert'))).toContain('Gold 3 only goes up to 22,000')
    form.save()
    await type('number', 9500)
    await type('date', day(28))
    expect(words(page.find((el) => el.attrs.role === 'alert'))).toContain("hasn't come yet")
    form.save()
    await settle()
    expect(account.saved()[day(21)]).toBe(119000)
  })

  it('follows a change from another device while open', async () => {
    await open(21)
    await elsewhere(21, 132700)
    await nextTick()
    form.save()
    await settle()
    expect(account.saved()[day(21)]).toBe(132700)
  })

  it('closes an open edit when a past season is listed, and says why', async () => {
    await open(21)
    props.readOnly = true
    await nextTick()
    expect(input('number')).toBeUndefined()
    expect(words(page.find(() => true))).toContain("can't be changed")
  })
})
