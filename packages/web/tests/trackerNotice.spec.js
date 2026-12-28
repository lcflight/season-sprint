// The tracker card says why a score wasn't saved, and what to do.
import { expect, it, vi } from 'vitest'
import { createSSRApp, reactive } from 'vue'
import { renderToString } from 'vue/server-renderer'

const state = reactive({
  formatWarnings: {},
  log: [],
  status: 'idle',
  badgePrompt: null,
  notice: null,
  unsaved: {},
  answered: [],
})
vi.mock('@/composables/useScreenTracker', () => ({
  useScreenTracker: () => ({
    state,
    isSupported: () => true,
    onPreview: () => () => {},
    refreshSharedCount: async () => {},
  }),
}))

let whole // the words of the whole card
async function text(notice) {
  vi.stubGlobal('window', { location: { origin: 'https://example.test' } })
  vi.stubGlobal('navigator', { userAgent: '' }) // Node 20 has none
  state.notice = notice
  const { default: Card } = await import('@/components/ScreenTrackerCard.vue')
  const html = await renderToString(createSSRApp(Card))
  vi.unstubAllGlobals()
  whole = html.replace(/<!--.*?-->|<[^>]+>/gs, '').replace(/\s+/g, ' ')
  const status = html.match(/<div role="status"[^>]*>(.*?)<\/div>/s)[1]
  return status
    .replace(/<!--.*?-->|<[^>]+>/gs, '')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
}

const below = {
  kind: 'below',
  mode: 'world-tour',
  value: 736,
  maxValue: 8000,
  total: 12736,
  saved: 17736,
  badge: 'Bronze 2',
}

it('says nothing in normal play', async () => {
  expect(await text(null)).toBe('')
})

it('gives what was read, what is saved and how to correct it', async () => {
  expect(await text(below)).toBe(
    "Your World Tour score wasn't saved. The game shows 736 / 8,000 (Bronze 2), which makes 12,736 fans. Your saved " +
      'score is higher (17,736), and fans never go down within a season. If the saved score is wrong, edit or delete ' +
      'it, then open the MODES tab in the game again.',
  )
  expect(await text({ ...below, answered: true })).toMatch(/again\. If Bronze 2 isn't your badge, name it again\.$/)
})

it('sends a match it cannot place to the MODES tab', async () => {
  const post = { kind: 'post', mode: 'world-tour', value: 4251, maxValue: 24000, saved: 184851 }
  expect(await text(post)).toBe(
    "Your last World Tour match isn't saved yet. The game showed 4,251 / 24,000 but not which badge, and it can't be " +
      'worked out from your saved 184,851 fans. Open the MODES tab in the game, which shows your badge, and the ' +
      'tracker will read it there.',
  )
  expect(await text({ ...post, saved: null })).toContain("there's no saved score to work it out from.")
})

it('answers an answer that was no longer needed', async () => {
  const answered = { kind: 'answered', mode: 'world-tour', badge: 'Platinum 4', saved: 189900 }
  expect(await text({ ...answered, same: true })).toBe('Thanks, Platinum 4 is noted. That score was already saved.')
  expect(await text({ ...answered, same: false })).toBe(
    'Thanks, Platinum 4 is noted. A newer score (189,900 fans) is already saved, so it stays.',
  )
})

it('says what stopping with the question open left out', async () => {
  expect(await text({ kind: 'unnamed', mode: 'world-tour', value: 6450, maxValue: 24000 })).toBe(
    "Your World Tour score 6,450 / 24,000 wasn't saved. The tracker stopped before its badge was named. Start it " +
      'again and open the MODES tab, or enter your score by hand.',
  )
})

it('says when a score is still to be saved, or was refused', async () => {
  const unsaved = async (why) => {
    state.unsaved = { 'world-tour': { value: 76000, day: '2026-12-26', why } }
    const shown = await text(null)
    state.unsaved = {}
    return shown
  }
  expect(await unsaved('unsent')).toBe(
    "Your World Tour score of 76,000 fans isn't saved. Season Sprint can't be reached, or you're signed out. It keeps trying.",
  )
  expect(await unsaved('conflict')).toContain('changed somewhere else meanwhile')
  expect(await unsaved('rejected')).toContain("The server didn't accept it.")
})

it('sends a taken-back answer to the MODES tab', async () => {
  expect(await text({ kind: 'reask', mode: 'ranked' })).toBe(
    'Open the MODES tab in the game with Ranked selected, and the tracker will ask for your badge again.',
  )
})

it("doesn't blame the game when it only can't read the second number (#291)", async () => {
  Object.assign(state, { width: 1600, height: 900, formatWarnings: { 'world-tour': { value: 6450, maxValue: null } } })
  await text(null)
  expect(whole).toContain('can read 6,450, but not the number after it.')
  expect(whole).toContain('at 1600×900, a higher game resolution may help')
  expect(whole).not.toContain('may have changed')
  state.formatWarnings = { 'world-tour': { value: 500, maxValue: 9000 } }
  await text(null)
  expect(whole).toContain('The game may have changed how it shows scores')
  state.formatWarnings = {}
})
