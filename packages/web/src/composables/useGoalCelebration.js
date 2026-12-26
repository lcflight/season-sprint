import { ref, watch } from 'vue'
import { loadStateWithKey, saveStateWithKey } from '@/utils/storage'

/**
 * Decides when to play the "goal reached" animation: once, when a goal that was
 * out of reach is reached.
 *
 * Seeing the total below the goal "arms" that goal (remembered in localStorage).
 * Only an armed goal can celebrate, and doing so disarms it. So reloading, or
 * picking a goal already passed, plays nothing, while a goal reached elsewhere
 * (another device, the tracker in a hidden tab) plays the next time the graph
 * is looked at.
 *
 * @param {object} opts
 * @param {string} opts.storageKey
 * @param {import('vue').Ref<string>} opts.goalKey  season + goal; '' while there
 *        is nothing to judge (still loading, no goal, a past season on screen)
 * @param {import('vue').Ref<boolean>} opts.reached
 * @param {import('vue').Ref<boolean>} opts.visible  the graph can be seen now
 */
export function useGoalCelebration({ storageKey, goalKey, reached, visible }) {
  const key = `season-sprint:${storageKey || 'line-graph'}:goal-armed:v1`
  let armed = loadStateWithKey(key)
  const celebrating = ref(false)

  function arm(v) {
    if (armed === v) return
    armed = v
    saveStateWithKey(key, v)
  }

  watch(
    [goalKey, reached, visible],
    ([goal, isReached, isVisible], [prevGoal] = []) => {
      if (goal !== prevGoal || !isReached) celebrating.value = false
      if (!goal) return
      if (!isReached) arm(goal)
      else if (armed === goal && isVisible) {
        arm('')
        celebrating.value = true
      }
    },
    { immediate: true }
  )

  return { celebrating, dismiss: () => (celebrating.value = false) }
}
