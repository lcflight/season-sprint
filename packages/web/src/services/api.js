import {
  CreateRecordInputSchema,
  BulkUpsertInputSchema,
  CreateApiKeyInputSchema,
  CreateFlagInputSchema,
  ToggleFlagInputSchema,
  SetUserOverrideInputSchema,
  SetUserAdminInputSchema,
  CreateDeletionRequestInputSchema,
  CreateBadgeSampleInputSchema,
  SetGoalInputSchema,
  UpdateRecordInputSchema,
} from '@season-sprint/shared'

const isLocalDevHost =
  typeof window !== 'undefined' &&
  (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')

const BASE = process.env.VUE_APP_API_BASE_URL || (isLocalDevHost ? 'http://localhost:8787' : '')

function requireApiBaseUrl() {
  if (!BASE) {
    throw new Error('Missing VUE_APP_API_BASE_URL for non-local environment. Configure your deployed worker URL.')
  }
  return BASE
}

// Validates a request payload against the shared API contract before it's sent,
// so a shape drift between web and server surfaces at the call site instead of
// as an opaque 400 from the worker.
function validateBody(schema, data) {
  const result = schema.safeParse(data)
  if (!result.success) {
    // The status the server would have answered with.
    throw withStatus(400, result.error.issues.map((issue) => issue.message).join(', '))
  }
  return result.data
}

const withStatus = (status, message) => Object.assign(new Error(message), { status })

// A request nobody answers must not hold up the saves behind it.
const giveUp = () => AbortSignal.timeout?.(20_000)

export async function getRecords(authorizationHeader, mode = 'world-tour') {
  if (!authorizationHeader) {
    throw new Error('Missing authorization header')
  }
  const apiBase = requireApiBaseUrl()
  const response = await fetch(`${apiBase}/me/records?mode=${encodeURIComponent(mode)}`, {
    headers: { Authorization: authorizationHeader },
    signal: giveUp(),
  })

  if (!response.ok) {
    throw withStatus(response.status, `Failed to fetch records: ${response.status}`)
  }

  return response.json()
}

export async function upsertRecord(date, winPoints, authorizationHeader, mode = 'world-tour') {
  if (!authorizationHeader) {
    throw new Error('Missing authorization header')
  }
  const apiBase = requireApiBaseUrl()
  const response = await fetch(`${apiBase}/me/records`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: authorizationHeader,
    },
    body: JSON.stringify(validateBody(CreateRecordInputSchema, { date, winPoints, mode })),
    signal: giveUp(),
  })

  if (!response.ok) {
    throw withStatus(response.status, `Failed to upsert record: ${response.status}`)
  }

  return response.json()
}

/** bar: 'shown' | 'hidden' in the points-per-day graph, or null to let the app decide. */
export function setRecordBar(id, bar, authorizationHeader) {
  return meFetch(`/me/records/${id}`, authorizationHeader, {
    method: 'PUT',
    body: JSON.stringify(validateBody(UpdateRecordInputSchema, { bar })),
  })
}

export async function deleteRecord(id, authorizationHeader) {
  if (!authorizationHeader) {
    throw new Error('Missing authorization header')
  }
  const apiBase = requireApiBaseUrl()
  const response = await fetch(`${apiBase}/me/records/${id}`, {
    method: 'DELETE',
    headers: { Authorization: authorizationHeader },
    signal: giveUp(),
  })

  if (!response.ok) {
    throw withStatus(response.status, `Failed to delete record: ${response.status}`)
  }

  return response.json()
}

export async function deleteAllRecords(authorizationHeader, mode = 'world-tour') {
  if (!authorizationHeader) {
    throw new Error('Missing authorization header')
  }
  const apiBase = requireApiBaseUrl()
  const response = await fetch(`${apiBase}/me/records?mode=${encodeURIComponent(mode)}`, {
    method: 'DELETE',
    headers: { Authorization: authorizationHeader },
    signal: giveUp(),
  })

  if (!response.ok) {
    throw withStatus(response.status, `Failed to delete records: ${response.status}`)
  }

  return response.json()
}

export async function bulkUpsertRecords(records, authorizationHeader, mode = 'world-tour') {
  if (!authorizationHeader) {
    throw new Error('Missing authorization header')
  }
  const apiBase = requireApiBaseUrl()
  const response = await fetch(`${apiBase}/me/records/bulk`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: authorizationHeader,
    },
    body: JSON.stringify(validateBody(BulkUpsertInputSchema, { records, mode })),
    signal: giveUp(),
  })

  if (!response.ok) {
    throw withStatus(response.status, `Failed to bulk upsert records: ${response.status}`)
  }

  return response.json()
}

export async function getApiKeys(authorizationHeader) {
  if (!authorizationHeader) {
    throw new Error('Missing authorization header')
  }
  const apiBase = requireApiBaseUrl()
  const response = await fetch(`${apiBase}/me/api-keys`, {
    headers: { Authorization: authorizationHeader },
  })

  if (!response.ok) {
    throw new Error(`Failed to fetch API keys: ${response.status}`)
  }

  return response.json()
}

export async function createApiKey(name, authorizationHeader) {
  if (!authorizationHeader) {
    throw new Error('Missing authorization header')
  }
  const apiBase = requireApiBaseUrl()
  const response = await fetch(`${apiBase}/me/api-keys`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: authorizationHeader,
    },
    body: JSON.stringify(validateBody(CreateApiKeyInputSchema, { name })),
  })

  if (!response.ok) {
    throw withStatus(response.status, `Failed to create API key: ${response.status}`)
  }

  return response.json()
}

export async function revokeApiKey(keyId, authorizationHeader) {
  if (!authorizationHeader) {
    throw new Error('Missing authorization header')
  }
  const apiBase = requireApiBaseUrl()
  const response = await fetch(`${apiBase}/me/api-keys/${keyId}`, {
    method: 'DELETE',
    headers: { Authorization: authorizationHeader },
  })

  if (!response.ok) {
    throw new Error(`Failed to revoke API key: ${response.status}`)
  }

  return response.json()
}

// ── Deletion requests ────────────────────────────────────────────────────────

// Authenticated — the account email is derived server-side from the
// caller's session, never sent from the client. Otherwise anyone could
// request deletion of someone else's account just by typing their email.
export async function requestAccountDeletion(reason, authorizationHeader) {
  if (!authorizationHeader) {
    throw new Error('Missing authorization header')
  }
  const apiBase = requireApiBaseUrl()
  const response = await fetch(`${apiBase}/me/deletion-requests`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: authorizationHeader,
    },
    body: JSON.stringify(validateBody(CreateDeletionRequestInputSchema, { reason: reason || undefined })),
  })

  if (!response.ok) {
    throw new Error(`Failed to submit deletion request: ${response.status}`)
  }

  return response.json()
}

export function adminListDeletionRequests(authorizationHeader) {
  return adminFetch('/admin/deletion-requests', authorizationHeader)
}

export function adminDismissDeletionRequest(id, authorizationHeader) {
  return adminFetch(`/admin/deletion-requests/${encodeURIComponent(id)}`, authorizationHeader, {
    method: 'DELETE',
  })
}

// ── Badge samples (opt-in, from the screen tracker) ────────────────────────

async function meFetch(path, authorizationHeader, options = {}) {
  if (!authorizationHeader) {
    throw new Error('Missing authorization header')
  }
  const apiBase = requireApiBaseUrl()
  const response = await fetch(`${apiBase}${path}`, {
    ...options,
    headers: {
      Authorization: authorizationHeader,
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    },
  })
  if (!response.ok) {
    throw new Error(`Request failed: ${response.status}`)
  }
  return response.json()
}

export function shareBadgeSample(sample, authorizationHeader) {
  return meFetch('/me/badge-samples', authorizationHeader, {
    method: 'POST',
    body: JSON.stringify(validateBody(CreateBadgeSampleInputSchema, sample)),
  })
}

export function countSharedBadgeSamples(authorizationHeader) {
  return meFetch('/me/badge-samples/count', authorizationHeader)
}

export function deleteSharedBadgeSamples(authorizationHeader) {
  return meFetch('/me/badge-samples', authorizationHeader, { method: 'DELETE' })
}

// ── Goal ranks ─────────────────────────────────────────────────────────────

/** The account's goal rank per mode, e.g. { "world-tour": "Gold 2" }. */
export async function getGoals(authorizationHeader) {
  return (await meFetch('/me/goals', authorizationHeader)).goals
}

export function setGoal(mode, badge, authorizationHeader) {
  return meFetch(`/me/goals/${mode}`, authorizationHeader, {
    method: 'PUT',
    body: JSON.stringify(validateBody(SetGoalInputSchema, { badge })),
  })
}

// ── Feature flags ───────────────────────────────────────────────────────────

export async function getFlags(authorizationHeader) {
  if (!authorizationHeader) {
    throw new Error('Missing authorization header')
  }
  const apiBase = requireApiBaseUrl()
  const response = await fetch(`${apiBase}/me/flags`, {
    headers: { Authorization: authorizationHeader },
    signal: giveUp(),
  })

  if (!response.ok) {
    throw new Error(`Failed to fetch flags: ${response.status}`)
  }

  return response.json()
}

async function adminFetch(path, authorizationHeader, options = {}) {
  if (!authorizationHeader) {
    throw new Error('Missing authorization header')
  }
  const apiBase = requireApiBaseUrl()
  const response = await fetch(`${apiBase}${path}`, {
    ...options,
    headers: {
      Authorization: authorizationHeader,
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers || {}),
    },
  })

  if (!response.ok) {
    throw new Error(`Admin request failed: ${response.status}`)
  }

  return response.json()
}

export function adminListFlags(authorizationHeader) {
  return adminFetch('/admin/flags', authorizationHeader)
}

export function adminCreateFlag(key, description, authorizationHeader) {
  return adminFetch('/admin/flags', authorizationHeader, {
    method: 'POST',
    body: JSON.stringify(validateBody(CreateFlagInputSchema, { key, description })),
  })
}

export function adminToggleFlag(key, enabledGlobally, authorizationHeader) {
  return adminFetch(`/admin/flags/${encodeURIComponent(key)}`, authorizationHeader, {
    method: 'PATCH',
    body: JSON.stringify(validateBody(ToggleFlagInputSchema, { enabledGlobally })),
  })
}

export function adminSearchUsers(email, authorizationHeader) {
  return adminFetch(`/admin/users?email=${encodeURIComponent(email)}`, authorizationHeader)
}

export function adminSetUserOverride(userId, flagKey, enabled, authorizationHeader) {
  return adminFetch(
    `/admin/users/${encodeURIComponent(userId)}/flags/${encodeURIComponent(flagKey)}`,
    authorizationHeader,
    { method: 'PUT', body: JSON.stringify(validateBody(SetUserOverrideInputSchema, { enabled })) },
  )
}

export function adminClearUserOverride(userId, flagKey, authorizationHeader) {
  return adminFetch(
    `/admin/users/${encodeURIComponent(userId)}/flags/${encodeURIComponent(flagKey)}`,
    authorizationHeader,
    { method: 'DELETE' },
  )
}

export function adminSetUserAdmin(userId, isAdmin, authorizationHeader) {
  return adminFetch(`/admin/users/${encodeURIComponent(userId)}`, authorizationHeader, {
    method: 'PATCH',
    body: JSON.stringify(validateBody(SetUserAdminInputSchema, { isAdmin })),
  })
}

/** `fresh`: not the token Clerk has at hand, which the server just turned down. */
export async function getAuthorizationHeader({ fresh = false } = {}) {
  try {
    const { getAuthToken } = await import('./clerk.js')
    const clerkToken = await getAuthToken(fresh ? { skipCache: true } : undefined)
    if (clerkToken) {
      return `Bearer ${clerkToken}`
    }
  } catch {
    // Clerk not available
  }

  // Fall back to dev token on localhost
  if (isLocalDevHost && process.env.VUE_APP_DEV_AUTH_TOKEN) {
    return process.env.VUE_APP_DEV_AUTH_TOKEN
  }

  return null
}
