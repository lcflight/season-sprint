// A stand-in for the server: one account's scores and goals, kept in memory.
// Use with vi.mock('@/services/api', () => account.api).
import { vi } from 'vitest'

export function createAccount() {
  const account = {
    signedIn: true,
    offline: false,
    records: [],
    goals: {},
    /** { '2026-12-25': 119000, … } */
    saved: (mode = 'world-tour') =>
      Object.fromEntries(
        account.records
          .filter((r) => r.mode === mode)
          .map((r) => [r.date.slice(0, 10), r.winPoints])
          .sort(),
      ),
    give(scores, mode = 'world-tour') {
      for (const [date, winPoints] of Object.entries(scores)) put(date, winPoints, mode)
    },
    reset() {
      Object.assign(account, { signedIn: true, offline: false, records: [], goals: {} })
      vi.clearAllMocks()
    },
  }
  let id = 0
  function put(date, winPoints, mode) {
    let record = account.records.find((r) => r.mode === mode && r.date.startsWith(date))
    if (record) record.winPoints = winPoints
    else account.records.push((record = { id: `r${++id}`, date: `${date}T00:00:00.000Z`, winPoints, mode }))
    return { ...record }
  }
  const call = (fn) =>
    vi.fn(async (...args) => {
      if (account.offline) throw new Error('offline')
      return fn(...args)
    })
  account.api = {
    getAuthorizationHeader: vi.fn(async () => (account.signedIn ? 'Bearer t' : null)),
    getRecords: call((auth, mode) => account.records.filter((r) => r.mode === mode).map((r) => ({ ...r }))),
    upsertRecord: call((date, winPoints, auth, mode) => ({ record: put(date, winPoints, mode) })),
    bulkUpsertRecords: call((rows, auth, mode) => ({ records: rows.map((r) => put(r.date, r.winPoints, mode)) })),
    setRecordBar: call((recordId, bar) => {
      const record = account.records.find((r) => r.id === recordId)
      record.bar = bar
      return { ...record }
    }),
    deleteRecord: call((recordId) => {
      account.records = account.records.filter((r) => r.id !== recordId)
    }),
    deleteAllRecords: call((auth, mode) => {
      account.records = account.records.filter((r) => r.mode !== mode)
    }),
    getGoals: call(() => ({ ...account.goals })),
    setGoal: call((mode, badge) => {
      account.goals[mode] = badge
    }),
    getFlags: call(() => ({ flags: {} })),
  }
  return account
}
