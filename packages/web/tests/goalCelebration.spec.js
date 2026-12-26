import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createSSRApp, nextTick, ref } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { useGoalCelebration } from '@/composables/useGoalCelebration'
import { seasonOrdinal } from '@/utils/seasonGoals'
import GoalSlam from '@/components/GoalSlam.vue'

const store = new Map()
vi.stubGlobal('localStorage', {
  getItem: (k) => store.get(k) ?? null,
  setItem: (k, v) => store.set(k, v),
})

/** One page load. */
function open({ goal = 'S12|Gold 1', reached = false, visible = true } = {}) {
  const s = { goalKey: ref(goal), reached: ref(reached), visible: ref(visible) }
  return { ...s, ...useGoalCelebration({ storageKey: 'world-tour', ...s }) }
}

describe('useGoalCelebration', () => {
  beforeEach(() => store.clear())

  it('plays when the goal is reached, and not again after a reload', async () => {
    const a = open()
    expect(a.celebrating.value).toBe(false)
    a.reached.value = true
    await nextTick()
    expect(a.celebrating.value).toBe(true)
    a.dismiss()
    expect(a.celebrating.value).toBe(false)
    expect(open({ reached: true }).celebrating.value).toBe(false)
  })

  it('plays on the next visit if the goal was reached elsewhere', () => {
    open()
    expect(open({ reached: true }).celebrating.value).toBe(true)
  })

  it('waits until the graph can be seen', async () => {
    const a = open({ visible: false })
    a.reached.value = true
    await nextTick()
    expect(a.celebrating.value).toBe(false)
    a.visible.value = true
    await nextTick()
    expect(a.celebrating.value).toBe(true)
  })

  it('ignores picking a goal that is already passed', async () => {
    const a = open()
    a.goalKey.value = 'S12|Silver 1'
    a.reached.value = true
    await nextTick()
    expect(a.celebrating.value).toBe(false)
  })

  it('does nothing while loading, when an empty total looks unreached', async () => {
    const a = open({ goal: '' })
    a.goalKey.value = 'S12|Gold 1'
    a.reached.value = true
    await nextTick()
    expect(a.celebrating.value).toBe(false)
  })

  it('stops when the goal changes', async () => {
    const a = open()
    a.reached.value = true
    await nextTick()
    a.goalKey.value = 'S12|Platinum 4'
    a.reached.value = false
    await nextTick()
    expect(a.celebrating.value).toBe(false)
  })
})

describe('GoalSlam', () => {
  const render = (props) => renderToString(createSSRApp(GoalSlam, { badge: 'Gold 2', total: 132500, unit: 'fans', seasonLabel: 'S12', ...props }))

  it('shows the badge, total and next goal', async () => {
    const html = await render({ nextBadge: 'Gold 1' })
    for (const t of ['Gold 2', '132,500 fans', 'S12', 'Next goal: Gold 1']) expect(html).toContain(t)
  })

  it('has no next goal at the top rank', async () => {
    const html = await render({ badge: 'Emerald 1' })
    expect(html).toContain('Top rank reached')
    expect(html).not.toContain('Next goal')
  })
})

describe('seasonOrdinal', () => {
  const seasons = ['Season 10', 'Season 11', 'PRIME TIME'].map((name) => ({ key: name, name }))
  it('counts on from the last numbered season', () => {
    expect(seasonOrdinal(seasons, 'Season 11')).toBe(11)
    expect(seasonOrdinal(seasons, 'PRIME TIME')).toBe(12)
    expect(seasonOrdinal(seasons, 'nope')).toBe(null)
  })
})
