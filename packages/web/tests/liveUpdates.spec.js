// The live connection on a bad network: it always comes back, there is never more
// than one, and it is gone when the page is.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.hoisted(() => {
  process.env.VUE_APP_API_BASE_URL = 'https://api.test'
})
vi.mock('@/services/api', () => ({ getAuthorizationHeader: async () => 'Bearer t' }))
import { connectLiveUpdates } from '@/services/liveUpdates'

let net // { online, tokens: requests for a token, sockets }
let status
let connections
const events = {}

class Socket {
  constructor() {
    this.alive = net.online
    this.closed = false
    net.sockets.push(this)
    setTimeout(() => this.alive && !this.closed && this.onopen?.())
  }
  send() {
    if (this.alive && net.online) setTimeout(() => this.onmessage?.({ data: 'pong' }))
  }
  close() {
    this.closed = true
  }
}
const listen = (name, fn) => (events[name] ??= new Set()).add(fn)
const unlisten = (name, fn) => events[name]?.delete(fn)
const happens = (name) => events[name]?.forEach((fn) => fn())
const after = (seconds) => vi.advanceTimersByTimeAsync(seconds * 1000)
const openSockets = () => net.sockets.filter((s) => !s.closed)

async function connect(handlers = {}) {
  const connection = await connectLiveUpdates({ onStatus: (s) => (status = s), ...handlers })
  connections.push(connection)
  return connection
}
/** The network goes, and the browser notices. */
function drop() {
  net.online = false
  openSockets().forEach((s) => s.onclose())
}

beforeEach(() => {
  net = { online: true, tokens: 0, sockets: [] }
  status = ''
  connections = []
  vi.useFakeTimers()
  vi.stubGlobal('WebSocket', Socket)
  vi.stubGlobal('window', { addEventListener: listen, removeEventListener: unlisten })
  vi.stubGlobal('document', { hidden: false, addEventListener: listen, removeEventListener: unlisten })
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      net.tokens++
      if (!net.online) throw new TypeError('Failed to fetch')
      return { ok: true, json: async () => ({ token: 'tok' }) }
    }),
  )
})
afterEach(() => {
  connections.forEach((c) => c.close())
  expect(vi.getTimerCount()).toBe(0)
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('a dropped connection (#212)', () => {
  it('comes back after the network was gone for a while', async () => {
    await connect()
    await after(1)
    expect(status).toBe('connected')
    drop()
    await after(10)
    expect(status).toBe('connecting')
    net.online = true
    await after(60)
    expect(status).toBe('connected')
    expect(openSockets()).toHaveLength(1)
  })

  it('connects later when the network was down at first', async () => {
    net.online = false
    await connect()
    await after(10)
    net.online = true
    await after(60)
    expect(status).toBe('connected')
  })

  it('tries less and less often, but at least every minute and a half', async () => {
    await connect()
    await after(1)
    drop()
    net.tokens = 0
    await after(3600)
    expect(net.tokens).toBeGreaterThan(3600 / 90)
    expect(net.tokens).toBeLessThan(3600 / 30 + 10)
  })

  it.each(['online', 'visibilitychange'])('tries at once on "%s", however long it was gone', async (name) => {
    await connect()
    await after(1)
    drop()
    await after(3600)
    net.online = true
    happens(name)
    happens(name)
    await after(0.1)
    expect(status).toBe('connected')
    await after(300)
    expect(openSockets()).toHaveLength(1)
  })

  it('does not wake because a tab gets hidden', async () => {
    await connect()
    await after(1)
    drop()
    await after(3600)
    const before = net.tokens
    document.hidden = true
    happens('visibilitychange')
    await after(0.1)
    expect(net.tokens).toBe(before)
    net.online = true
    happens('online') // but the tracker saves while the game covers the tab
    await after(0.1)
    expect(status).toBe('connected')
  })

  it('notices a socket that died without a word, soon after the tab is looked at again', async () => {
    await connect()
    await after(1)
    net.sockets[0].alive = false // the phone was locked
    happens('visibilitychange')
    await after(13)
    expect(net.sockets).toHaveLength(2)
    expect(status).toBe('connected')
    expect(openSockets()).toHaveLength(1)
  })

  it('leaves a working connection alone', async () => {
    await connect()
    await after(1)
    happens('online')
    happens('visibilitychange')
    await after(3600)
    expect([net.sockets.length, net.tokens]).toEqual([1, 1])
  })

  it('goes on when a token request gets no answer', async () => {
    fetch.mockImplementationOnce(() => new Promise(() => {}))
    await connect()
    await after(30)
    expect(status).toBe('connected')
  })

  it('spreads out the reconnects of many people', async () => {
    const waits = []
    for (const random of [0, 0.5, 0.99]) {
      vi.spyOn(Math, 'random').mockReturnValue(random)
      const connection = await connect()
      await after(1)
      const socket = net.sockets.at(-1)
      net.tokens = 0
      const start = Date.now()
      socket.onclose()
      while (!net.tokens) await after(0.1)
      waits.push(Date.now() - start)
      connection.close()
    }
    vi.restoreAllMocks()
    expect(waits[1] - waits[0]).toBeGreaterThan(900)
    expect(waits[2] - waits[1]).toBeGreaterThan(900)
  })
})

describe('closing (#218)', () => {
  it('while the token is on its way opens nothing', async () => {
    let answer
    fetch.mockImplementationOnce(() => new Promise((r) => (answer = r)))
    const connection = await connect() // can be closed before it is connected
    await after(1)
    connection.close()
    answer({ ok: true, json: async () => ({ token: 'tok' }) })
    await after(600)
    expect(net.sockets).toEqual([])
    expect(status).toBe('disconnected')
  })

  it('stops the socket, the retries and the wake-ups', async () => {
    const connection = await connect()
    await after(1)
    drop()
    connection.close()
    net.online = true
    net.tokens = 0
    happens('online')
    happens('visibilitychange')
    await after(600)
    expect(net.tokens).toBe(0)
    expect(openSockets()).toEqual([])
    expect(status).toBe('disconnected')
  })
})

it('passes on what the server sends', async () => {
  const onUpsert = vi.fn()
  await connect({ onUpsert })
  await after(1)
  net.sockets[0].onmessage({ data: JSON.stringify({ event: 'record:upsert', data: { id: 'a' } }) })
  expect(onUpsert).toHaveBeenCalledWith({ id: 'a' })
})
