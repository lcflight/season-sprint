import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createSSRApp, nextTick, ref } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { seasonOrdinal } from '@/utils/seasonGoals'
import GoalSlam from '@/components/GoalSlam.vue'

let useGoalCelebration

/** The graph mounting. */
function open({ goal = 'S12|Gold 1', reached = false, visible = true } = {}) {
  const s = { goalKey: ref(goal), reached: ref(reached), visible: ref(visible) }
  return { ...s, ...useGoalCelebration({ storageKey: 'world-tour', ...s }) }
}
async function loadPage() {
  vi.resetModules()
  ;({ useGoalCelebration } = await import('@/composables/useGoalCelebration'))
}

describe('useGoalCelebration', () => {
  beforeEach(loadPage)

  it('plays when the goal is reached', async () => {
    const a = open()
    expect(a.celebrating.value).toBe(false)
    a.reached.value = true
    await nextTick()
    expect(a.celebrating.value).toBe(true)
  })

  it('plays on every page load at the goal, even after returning to the graph', async () => {
    const a = open({ reached: true })
    expect(a.celebrating.value).toBe(true)
    a.returnToGraph()
    expect(a.celebrating.value).toBe(false)
    await loadPage()
    expect(open({ reached: true }).celebrating.value).toBe(true)
  })

  it('stays on the graph when switching modes and back', () => {
    open({ reached: true }).returnToGraph()
    expect(open({ reached: true }).celebrating.value).toBe(false)
  })

  it('plays again after dropping below the goal and reaching it again', async () => {
    const a = open({ reached: true })
    a.returnToGraph()
    for (const v of [false, true]) {
      a.reached.value = v
      await nextTick()
    }
    expect(a.celebrating.value).toBe(true)
  })

  it('waits until the graph can be seen, then stays', async () => {
    const a = open({ reached: true, visible: false })
    expect(a.celebrating.value).toBe(false)
    a.visible.value = true
    await nextTick()
    expect(a.celebrating.value).toBe(true)
    a.visible.value = false
    await nextTick()
    expect(a.celebrating.value).toBe(true)
  })

  it('ignores picking a goal that is already passed', async () => {
    const a = open()
    a.goalKey.value = 'S12|Silver 1'
    a.reached.value = true
    a.returnToGraph() // as LineGraph's onSelectGoal does
    await nextTick()
    expect(a.celebrating.value).toBe(false)
  })

  it('waits for the points to load', async () => {
    const a = open({ goal: '', reached: true })
    expect(a.celebrating.value).toBe(false)
    a.goalKey.value = 'S12|Gold 1'
    await nextTick()
    expect(a.celebrating.value).toBe(true)
  })

  it('stops when the goal changes', async () => {
    const a = open({ reached: true })
    a.goalKey.value = 'S12|Platinum 4'
    a.reached.value = false
    await nextTick()
    expect(a.celebrating.value).toBe(false)
  })
})

describe('GoalSlam', () => {
  const render = (props) =>
    renderToString(
      createSSRApp(GoalSlam, { badge: 'Gold 2', total: 132500, unit: 'fans', seasonLabel: 'S12', ...props }),
    )

  it('shows the badge, total and next goal', async () => {
    const html = await render({ nextBadge: 'Gold 1' })
    for (const t of ['Gold 2', '132,500 fans', 'S12', 'Next goal: Gold 1', 'Return to Graph']) expect(html).toContain(t)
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
