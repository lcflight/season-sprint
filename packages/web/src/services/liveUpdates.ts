import { within } from '@/utils/within'
import { getAuthorizationHeader } from './api'
import type { LiveUpdate, LiveUpdates, StreamTokenAnswer } from '@season-sprint/shared'

const isLocalDevHost =
  typeof window !== 'undefined' &&
  (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')

const BASE = process.env.VUE_APP_API_BASE_URL || (isLocalDevHost ? 'http://localhost:8787' : '')

/**
 * Fetch a short-lived stream token (5 min TTL) from the server.
 * Uses the normal Clerk auth header.
 */
async function getStreamToken(): Promise<string | null> {
  const authHeader = await getAuthorizationHeader()
  if (!authHeader) return null
  const res = await fetch(`${BASE}/me/stream/token`, {
    method: 'POST',
    headers: { Authorization: authHeader },
  })
  if (!res.ok) return null
  const data: StreamTokenAnswer = await res.json()
  return data.token
}

interface Handlers {
  onStatus?: (status: 'disconnected' | 'connecting' | 'connected') => void
  onUpsert?: (record: LiveUpdates['record:upsert']) => void
  onDelete?: (payload: LiveUpdates['record:delete']) => void
  onDeleteAll?: (payload: LiveUpdates['record:delete-all']) => void
  onBulkUpsert?: (payload: LiveUpdates['record:bulk-upsert']) => void
  onGoal?: (goal: LiveUpdates['goal:update']) => void
}

/**
 * Opens a WebSocket connection to /me/stream for real-time record updates. While
 * it is down it keeps trying, less and less often, and at once when the browser
 * comes back online or the tab is looked at again. Messages are a LiveUpdate as JSON.
 *
 * Resolves before it is connected, so it can always be closed.
 */
export async function connectLiveUpdates(handlers: Handlers): Promise<{ close: () => void }> {
  if (!BASE) return { close() {} }

  // http -> ws, https -> wss
  const wsBase = BASE.replace(/^http/, 'ws')

  let ws: WebSocket | null = null
  let connected = false
  let closed = false
  let opening = false
  let failures = 0
  let pingTimer: ReturnType<typeof setInterval> | undefined
  let answerTimer: ReturnType<typeof setTimeout> | undefined
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined

  function dispatch(message: string) {
    let parsed: LiveUpdate | null
    try {
      parsed = JSON.parse(message)
    } catch {
      return // e.g. "pong" keepalive
    }
    const { event, data } = parsed || ({} as LiveUpdate)
    switch (event) {
      case 'record:upsert':
        handlers.onUpsert?.(data)
        break
      case 'record:delete':
        handlers.onDelete?.(data)
        break
      case 'record:delete-all':
        handlers.onDeleteAll?.(data)
        break
      case 'record:bulk-upsert':
        handlers.onBulkUpsert?.(data)
        break
      case 'goal:update':
        handlers.onGoal?.(data)
        break
    }
  }

  /** Lets go of the socket without waiting for it: a dead one can take minutes to say so. */
  function drop() {
    clearInterval(pingTimer)
    clearTimeout(answerTimer)
    clearTimeout(reconnectTimer)
    answerTimer = undefined
    connected = false
    if (!ws) return
    ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null
    try {
      ws.close()
    } catch {
      // ignore
    }
    ws = null
  }

  function reconnect() {
    drop()
    handlers.onStatus?.('connecting')
    // Spread out: when the server restarts, everybody reconnects at once.
    const wait = Math.min(2000 * 2 ** failures++, 60_000)
    reconnectTimer = setTimeout(open, wait * (0.5 + Math.random()))
  }

  function expectAnswer(ms: number) {
    answerTimer ??= setTimeout(reconnect, ms)
  }

  // Keeps the socket warm, and finds out if it died: the server answers "pong".
  function ping() {
    try {
      ws!.send('ping')
    } catch {
      // no answer will come
    }
    expectAnswer(8000)
  }

  async function open() {
    if (closed || opening || ws) return
    clearTimeout(reconnectTimer)
    opening = true
    handlers.onStatus?.('connecting')
    const token = await within(20_000, getStreamToken()).catch(() => null)
    opening = false
    if (closed) return
    if (!token) return reconnect()

    ws = new WebSocket(`${wsBase}/me/stream?token=${encodeURIComponent(token)}`)
    expectAnswer(20_000)
    ws.onopen = () => {
      connected = true
      handlers.onStatus?.('connected')
      pingTimer = setInterval(ping, 25000)
      ping()
    }
    ws.onmessage = (e) => {
      failures = 0
      clearTimeout(answerTimer)
      answerTimer = undefined
      dispatch(e.data)
    }
    ws.onclose = reconnect
    ws.onerror = reconnect
  }

  /** The browser is back online, or the tab is looked at again. */
  function wake() {
    if (connected) ping()
    else {
      failures = 0
      open()
    }
  }
  const onVisibility = () => document.hidden || wake()
  window.addEventListener('online', wake)
  document.addEventListener('visibilitychange', onVisibility)

  open()

  return {
    close() {
      closed = true
      window.removeEventListener('online', wake)
      document.removeEventListener('visibilitychange', onVisibility)
      drop()
      handlers.onStatus?.('disconnected')
    },
  }
}
