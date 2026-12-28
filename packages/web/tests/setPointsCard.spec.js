import { describe, expect, it, vi } from 'vitest'
import { createSSRApp } from 'vue'
import { renderToString } from 'vue/server-renderer'
import SetPointsCard from '@/components/SetPointsCard.vue'
import { start } from './helpers/component'

const render = (p) => renderToString(createSSRApp(SetPointsCard, p))

describe('SetPointsCard', () => {
  it('starts on the saved badge, so only the first number has to be typed', async () => {
    const html = await render({ fans: true, total: 76050 })
    expect(html).toMatch(/<option(?=[^>]* selected)[^>]*>Silver 1</)
    expect(html).toContain('placeholder="4050"')
    expect(html).toContain('/ 18,000')
    expect(html.match(/type="number"/g)).toHaveLength(1)
  })

  it('offers unranked and every badge up to Emerald 1', async () => {
    const html = await render({ fans: true })
    expect(html.match(/<option/g)).toHaveLength(25)
    expect(html).toMatch(/<option(?=[^>]* selected)[^>]*>Unranked</)
    expect(html).toContain('/ 2,000')
  })

  it('asks for the total when the season has no fans', async () => {
    const html = await render({ fans: false })
    expect(html).toContain('placeholder="points"')
    expect(await render({ fans: false, total: 500 })).toContain('placeholder="500"')
    expect(html).not.toContain('Your current badge')
  })

  it("starts a custom date on today's date here, even late in the evening", async () => {
    process.env.TZ = 'America/New_York'
    vi.useFakeTimers({ now: new Date('2026-12-27T01:30:00Z'), toFake: ['Date'] })
    const card = start(SetPointsCard)
    expect(card.vm.customDate).toBe('2026-12-26')
    card.stop()
    vi.useRealTimers()
    process.env.TZ = 'UTC'
  })
})
