import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import WORLD_TOUR from '@/data/worldTourRanks.json'

// THE FINALS changes these most seasons, so catch a slip when they're edited.
// Season 12's World Tour table is checked in seasonGoals.spec.js.
const rankedVue = readFileSync(new URL('../src/views/Ranked.vue', import.meta.url), 'utf8')
const RANKED = [...rankedVue.matchAll(/badge:\s*'([^']+)',\s*points:\s*(\d+)/g)].map((m) => ({
  badge: m[1],
  points: Number(m[2]),
}))

const badges = (metals) => metals.flatMap((metal) => [4, 3, 2, 1].map((tier) => `${metal} ${tier}`))
const METALS = ['Bronze', 'Silver', 'Gold', 'Platinum', 'Diamond']

describe.each([
  ['World Tour, Season 11 and earlier', WORLD_TOUR, badges([...METALS, 'Emerald'])],
  ['Ranked', RANKED, badges(METALS)],
])('%s', (_, table, expected) => {
  it('has every badge once, lowest first', () => {
    expect(table.map((r) => r.badge)).toEqual(expected)
  })
  it('needs more for each badge than the one before', () => {
    for (let i = 1; i < table.length; i++) expect(table[i].points).toBeGreaterThan(table[i - 1].points)
  })
})
