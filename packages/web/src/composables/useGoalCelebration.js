import { ref, watch } from 'vue'

// Goals the user has returned to the graph from, or picked when already passed.
// Module-level: it lasts until the page is loaded again, and switching between
// World Tour and Ranked (which remounts the graph) keeps it.
const returned = new Set()

/**
 * Decides when the "goal reached" screen covers the graph: whenever the goal is
 * reached, on every page load, until the user returns to the graph.
 *
 * @param {object} opts
 * @param {string} opts.storageKey  tells the graphs apart
 * @param {import('vue').Ref<string>} opts.goalKey  season + goal; '' while there
 *        is nothing to judge (still loading, no goal, a past season on screen)
 * @param {import('vue').Ref<boolean>} opts.reached
 * @param {import('vue').Ref<boolean>} opts.visible  the graph can be seen now;
 *        the animation waits for it, but doesn't end with it
 */
export function useGoalCelebration({ storageKey, goalKey, reached, visible }) {
  const id = (goal) => `${storageKey}|${goal}`
  const celebrating = ref(false)

  watch(
    [goalKey, reached, visible],
    ([goal, isReached, isVisible], [prevGoal] = []) => {
      if (goal !== prevGoal || !isReached) celebrating.value = false
      if (!goal) return
      // Below the goal (again): reaching it is news.
      if (!isReached) returned.delete(id(goal))
      else if (isVisible && !returned.has(id(goal))) celebrating.value = true
    },
    { immediate: true },
  )

  /** Back to the graph: this goal stays quiet until the next page load. */
  function returnToGraph() {
    returned.add(id(goalKey.value))
    celebrating.value = false
  }

  return { celebrating, returnToGraph }
}
