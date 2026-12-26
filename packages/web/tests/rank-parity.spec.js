import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolve, dirname } from 'node:path'

/**
 * Cross-client parity guard for the World Tour domain data.
 *
 * The rank-threshold tables are duplicated, by hand, in the web JSON/Vue source
 * of truth and the iOS Swift app. THE FINALS re-tunes these values most seasons,
 * and nothing else stops the two copies from silently drifting (CI builds/tests
 * only web + server). The Android app is end of life, so its copy isn't checked.
 *
 * This test reads the Swift source directly and asserts it still matches the
 * web source of truth verbatim, so any edit that touches one copy without
 * the other fails CI loudly. It does NOT compile Swift — it parses the
 * literal tables, which is enough to catch value/ordering drift.
 *
 * Sources of truth:
 *   - World Tour thresholds: packages/web/src/data/worldTourRanks.json (Season 11 and earlier)
 *   - World Tour fans thresholds: packages/web/src/data/worldTourRanksBySeason.json ("Season 12")
 *   - Ranked thresholds: packages/web/src/views/Ranked.vue (RANKED_THRESHOLDS)
 */

const here = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(here, '../../..')
const read = (rel) => readFileSync(resolve(repoRoot, rel), 'utf8')

const SWIFT_RANK = 'packages/ios/Sources/SeasonSprint/Domain/Rank.swift'

// --- parsers (literal tables only; deliberately strict so format changes surface) ---

// Rank.swift declares several threshold tables (World Tour, fans, Ranked) using the
// same `Threshold(...)` literal syntax, so the threshold parsers must be scoped to one
// array declaration at a time rather than matching every `Threshold(...)` in the file.
// `open` is the exact text marking the start of the array body (e.g. `"= ["`),
// searched for *after* `arrayName` — not just the next bracket, since a
// Swift `[Threshold]` type annotation contains its own `[`/`]` before the real one.
function extractBlock(src, arrayName, open, close) {
  const start = src.indexOf(arrayName)
  if (start === -1) throw new Error(`could not find \`${arrayName}\` in source`)
  const openIdx = src.indexOf(open, start)
  if (openIdx === -1) throw new Error(`could not find \`${open}\` after \`${arrayName}\``)
  const bodyStart = openIdx + open.length
  const closeIdx = src.indexOf(`\n${close}`, bodyStart)
  if (closeIdx === -1) throw new Error(`could not find the \`${arrayName}\` array body`)
  return src.slice(bodyStart, closeIdx)
}

// Swift:  Threshold(badge: "Bronze 4", points: 25)
function parseSwiftThresholds(block) {
  return [...block.matchAll(/Threshold\(badge:\s*"([^"]+)",\s*points:\s*(\d+)\)/g)].map(
    (m) => ({ badge: m[1], points: Number(m[2]) })
  )
}

// Web:  { badge: 'Bronze 4', points: 0 }
function parseWebThresholds(block) {
  return [...block.matchAll(/badge:\s*'([^']+)',\s*points:\s*(\d+)/g)].map((m) => ({
    badge: m[1],
    points: Number(m[2]),
  }))
}

const jsonThresholds = JSON.parse(read('packages/web/src/data/worldTourRanks.json'))
const jsonFansThresholds = JSON.parse(read('packages/web/src/data/worldTourRanksBySeason.json'))['Season 12'].thresholds
const swiftSrc = read(SWIFT_RANK)
const rankedVueSrc = read('packages/web/src/views/Ranked.vue')

const swiftWorldTourBlock = extractBlock(swiftSrc, 'let worldTourThresholds', '= [', ']')
const swiftThresholds = parseSwiftThresholds(swiftWorldTourBlock)

const swiftFansThresholds = parseSwiftThresholds(
  extractBlock(swiftSrc, 'let worldTourFansThresholds', '= [', ']')
)

const swiftRankedBlock = extractBlock(swiftSrc, 'let rankedThresholds', '= [', ']')
const webRankedBlock = extractBlock(rankedVueSrc, 'RANKED_THRESHOLDS', '= [', ']')
const swiftRankedThresholds = parseSwiftThresholds(swiftRankedBlock)
const webRankedThresholds = parseWebThresholds(webRankedBlock)

describe('World Tour rank threshold parity (web JSON ↔ iOS)', () => {
  it('the JSON source of truth is non-empty and strictly ascending', () => {
    expect(jsonThresholds.length).toBeGreaterThan(0)
    for (let i = 1; i < jsonThresholds.length; i++) {
      expect(jsonThresholds[i].points).toBeGreaterThan(jsonThresholds[i - 1].points)
    }
  })

  // Guard: a regex that silently matched nothing must fail here, not pass a
  // vacuous comparison of two empty arrays elsewhere.
  it('parsers found the same number of thresholds as the JSON', () => {
    expect(swiftThresholds).toHaveLength(jsonThresholds.length)
  })

  it('iOS Rank.swift matches the JSON verbatim (badge + points, in order)', () => {
    expect(swiftThresholds).toEqual(jsonThresholds)
  })
})

describe('Ranked rank threshold parity (web Ranked.vue ↔ iOS)', () => {
  it('the web source of truth is non-empty and strictly ascending', () => {
    expect(webRankedThresholds.length).toBeGreaterThan(0)
    for (let i = 1; i < webRankedThresholds.length; i++) {
      expect(webRankedThresholds[i].points).toBeGreaterThan(webRankedThresholds[i - 1].points)
    }
  })

  // Guard: a regex that silently matched nothing must fail here, not pass a
  // vacuous comparison of two empty arrays elsewhere.
  it('parsers found the same number of thresholds as the web source', () => {
    expect(swiftRankedThresholds).toHaveLength(webRankedThresholds.length)
  })

  it('iOS Rank.swift matches Ranked.vue verbatim (badge + points, in order)', () => {
    expect(swiftRankedThresholds).toEqual(webRankedThresholds)
  })
})

describe('World Tour fans threshold parity (web JSON ↔ iOS)', () => {
  it('parsers found the same number of thresholds as the JSON', () => {
    expect(jsonFansThresholds.length).toBeGreaterThan(0)
    expect(swiftFansThresholds).toHaveLength(jsonFansThresholds.length)
  })

  it('iOS Rank.swift matches the JSON verbatim', () => {
    expect(swiftFansThresholds).toEqual(jsonFansThresholds)
  })
})
