// "Today" while a page stays open for days (#220).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'
import { useToday } from '@/composables/useToday'
import { usePointsData } from '@/composables/usePointsData'
import SetPointsCard from '@/components/SetPointsCard.vue'
import { start } from './helpers/component'

const { account } = await vi.hoisted(async () => ({ account: (await import('./helpers/account')).createAccount() }))
vi.mock('@/services/api', () => account.api)
vi.mock('@/services/liveUpdates', () => ({ connectLiveUpdates: async () => ({ close() {} }) }))

const MINUTE = 60_000
let scope
let listeners
beforeEach(() => {
  account.reset()
  process.env.TZ = 'America/New_York'
  vi.useFakeTimers({ now: new Date('2026-12-26T23:58:30'), toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  listeners = new Set()
  vi.stubGlobal('document', {
    readyState: 'complete',
    hidden: false,
    addEventListener: (name, f) => listeners.add(f),
    removeEventListener: (name, f) => listeners.delete(f),
  })
  scope = effectScope()
})
afterEach(() => {
  scope.stop()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  process.env.TZ = 'UTC'
})

describe('today', () => {
  it('changes at midnight here, on a page that stays visible', () => {
    const today = scope.run(useToday)
    vi.advanceTimersByTime(89_999)
    expect(today.value).toBe('2026-12-26')
    vi.advanceTimersByTime(1)
    expect(today.value).toBe('2026-12-27')
    vi.advanceTimersByTime(24 * 60 * MINUTE)
    expect(today.value).toBe('2026-12-28')
  })

  it('is right within a minute after the computer slept', () => {
    const today = scope.run(useToday)
    vi.setSystemTime(new Date('2026-12-29T08:00:00'))
    vi.advanceTimersByTime(MINUTE)
    expect(today.value).toBe('2026-12-29')
  })

  it('is right at once when the page is looked at again', () => {
    const today = scope.run(useToday)
    vi.setSystemTime(new Date('2026-12-29T08:00:00'))
    listeners.forEach((f) => f())
    expect(today.value).toBe('2026-12-29')
  })

  it('is watched once for everybody, and no longer when nobody needs it', () => {
    const other = effectScope()
    expect(scope.run(useToday)).toBe(other.run(useToday))
    expect([listeners.size, vi.getTimerCount()]).toEqual([1, 1])
    other.stop()
    expect([listeners.size, vi.getTimerCount()]).toEqual([1, 1])
    scope.stop()
    expect([listeners.size, vi.getTimerCount()]).toEqual([0, 0])
  })
})

it("shows the new day's gain after midnight, not yesterday's", async () => {
  account.give({ '2026-12-25': 100000, '2026-12-26': 105000 })
  const data = scope.run(() =>
    usePointsData({
      isSeasonValid: ref(true),
      seasonStart: ref('2026-10-20'),
      seasonEnd: ref('2027-02-03'),
      autoSetSeasonFromImport: ref(false),
    }),
  )
  await data.loadPointsFromAPI()
  expect(data.todayGain.value).toBe(5000)
  vi.advanceTimersByTime(2 * MINUTE)
  expect([data.todayPoint.value, data.todayGain.value]).toEqual([null, 0])
  await data.addWinPoints(119000)
  expect(data.todayGain.value).toBe(14000)
})

describe('the custom date', () => {
  let card
  const midnight = async () => {
    vi.advanceTimersByTime(2 * MINUTE)
    await nextTick()
  }
  beforeEach(() => (card = start(SetPointsCard, { fans: true, total: 76050 })))
  afterEach(() => card.stop())

  it('starts on the new day', async () => {
    await midnight()
    expect(card.vm.customDate).toBe('2026-12-27')
  })

  it("doesn't change under somebody who has it open", async () => {
    card.vm.useCustomDate = true
    card.vm.fansInRank = 5000
    await midnight()
    expect([card.vm.customDate, card.vm.fansInRank]).toEqual(['2026-12-26', 5000])
  })

  it('stays the one that was picked', async () => {
    card.vm.useCustomDate = true
    card.vm.customDate = '2026-12-20'
    card.vm.useCustomDate = false
    await midnight()
    expect(card.vm.customDate).toBe('2026-12-20')
  })
})
