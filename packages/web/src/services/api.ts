import {
  CreateRecordInputSchema,
  BulkUpsertInputSchema,
  CreateApiKeyInputSchema,
  CreateFlagInputSchema,
  ToggleFlagInputSchema,
  SetUserOverrideInputSchema,
  SetUserAdminInputSchema,
  ScheduleDeletionInputSchema,
  DeleteAccountInputSchema,
  CreateBadgeSampleInputSchema,
  SetGoalInputSchema,
  CountUseInputSchema,
  UpdateRecordInputSchema,
  type AccountDeletionAnswer,
  type AccountToDelete,
  type ApiKeyInfo,
  type BarChoice,
  type BulkUpsertAnswer,
  type ClearUserOverrideAnswer,
  type CountBadgeSamplesAnswer,
  type CreateApiKeyAnswer,
  type CreateBadgeSampleAnswer,
  type DeleteAccountAnswer,
  type CreateRecordAnswer,
  type DeleteAllRecordsAnswer,
  type DeleteBadgeSamplesAnswer,
  type DeleteRecordAnswer,
  type DeletionRequestInfo,
  type DeletionsPause,
  type DeleteGoneAccountAnswer,
  type GoneAccount,
  type DismissDeletionRequestAnswer,
  type Flag,
  type FoundUser,
  type GameMode,
  type GoalsAnswer,
  type MyFlagsAnswer,
  type RevokeApiKeyAnswer,
  type SavedRecord,
  type SetGoalAnswer,
  type SetUserAdminAnswer,
  type UsageStats,
  type UsageCounts,
  type Counted,
  type BadgeMetrics,
  type BadgeSampleInfo,
  type ReviewBadgeSampleAnswer,
  type ReviewBadgeSampleInput,
  ReviewBadgeSampleInputSchema,
  type SetUserOverrideAnswer,
} from '@season-sprint/shared'

/** From getAuthorizationHeader. Without one, a request isn't made and throws. */
type Authorization = string | null

interface RequestOptions {
  method?: string
  body?: string
  headers?: Record<string, string>
  signal?: AbortSignal
}

/** The part of a zod schema that is used here. */
interface Schema<T> {
  safeParse(data: unknown): { success: true; data: T } | { success: false; error: { issues: { message: string }[] } }
}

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
function validateBody<T>(schema: Schema<T>, data: unknown): T {
  const result = schema.safeParse(data)
  if (!result.success) {
    // The status the server would have answered with.
    throw withStatus(400, result.error.issues.map((issue) => issue.message).join(', '))
  }
  return result.data
}

const withStatus = (status: number, message: string) => Object.assign(new Error(message), { status })

// A request nobody answers must not hold up the saves behind it.
const giveUp = () => AbortSignal.timeout?.(20_000)

export async function getRecords(
  authorizationHeader: Authorization,
  mode: GameMode = 'world-tour',
): Promise<SavedRecord[]> {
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

export async function upsertRecord(
  date: string,
  winPoints: number,
  authorizationHeader: Authorization,
  mode: GameMode = 'world-tour',
): Promise<CreateRecordAnswer> {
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

/** Whether this score's bar is in the points-per-day graph. */
export function setRecordBar(id: string, bar: BarChoice, authorizationHeader: Authorization): Promise<SavedRecord> {
  return meFetch(`/me/records/${id}`, authorizationHeader, {
    method: 'PUT',
    body: JSON.stringify(validateBody(UpdateRecordInputSchema, { bar })),
  })
}

export async function deleteRecord(id: string, authorizationHeader: Authorization): Promise<DeleteRecordAnswer> {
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

export async function deleteAllRecords(
  authorizationHeader: Authorization,
  mode: GameMode = 'world-tour',
): Promise<DeleteAllRecordsAnswer> {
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

export async function bulkUpsertRecords(
  records: { date: string; winPoints: number }[],
  authorizationHeader: Authorization,
  mode: GameMode = 'world-tour',
): Promise<BulkUpsertAnswer> {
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

export async function getApiKeys(authorizationHeader: Authorization): Promise<ApiKeyInfo[]> {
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

export async function createApiKey(name: string, authorizationHeader: Authorization): Promise<CreateApiKeyAnswer> {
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

export async function revokeApiKey(keyId: string, authorizationHeader: Authorization): Promise<RevokeApiKeyAnswer> {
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

// ── Deleting your own account ───────────────────────────────────────────────

/** Whether the account of whoever is signed in is going to be deleted, and when. */
export function getAccountDeletion(authorizationHeader: Authorization): Promise<AccountDeletionAnswer> {
  return meFetch('/me/account-deletion', authorizationHeader, { signal: giveUp() })
}

/** Has it deleted after the waiting period. They have to confirm that it's them first (confirmIdentity.ts). */
export async function scheduleAccountDeletion(
  reason: string,
  authorizationHeader: Authorization,
): Promise<AccountDeletionAnswer> {
  const body = validateBody(ScheduleDeletionInputSchema, { reason: reason || undefined })
  return meFetch('/me/account-deletion', authorizationHeader, {
    method: 'POST',
    body: JSON.stringify(body),
    signal: giveUp(),
  })
}

export function cancelAccountDeletion(authorizationHeader: Authorization): Promise<AccountDeletionAnswer> {
  return meFetch('/me/account-deletion', authorizationHeader, { method: 'DELETE', signal: giveUp() })
}

// ── Deletion requests (admin) ───────────────────────────────────────────────

export function adminListDeletionRequests(authorizationHeader: Authorization): Promise<DeletionRequestInfo[]> {
  return adminFetch('/admin/deletion-requests', authorizationHeader)
}

export function adminDismissDeletionRequest(
  id: string,
  authorizationHeader: Authorization,
): Promise<DismissDeletionRequestAnswer> {
  return adminFetch(`/admin/deletion-requests/${encodeURIComponent(id)}`, authorizationHeader, {
    method: 'DELETE',
  })
}

/** What deleting the account behind a request would delete. */
export function adminGetAccountToDelete(id: string, authorizationHeader: Authorization): Promise<AccountToDelete> {
  return adminFetch(`/admin/deletion-requests/${encodeURIComponent(id)}/account`, authorizationHeader)
}

/** Deletes it for good. `email` is the request's address, typed by the admin. */
export async function adminDeleteAccount(
  id: string,
  email: string,
  authorizationHeader: Authorization,
): Promise<DeleteAccountAnswer> {
  return adminFetch(`/admin/deletion-requests/${encodeURIComponent(id)}/delete-account`, authorizationHeader, {
    method: 'POST',
    body: JSON.stringify(validateBody(DeleteAccountInputSchema, { email })),
  })
}

/** Whether deletions are paused because the database looks restored, and what resuming does. */
export function adminGetDeletionsPause(authorizationHeader: Authorization): Promise<DeletionsPause> {
  return adminFetch('/admin/deletions-pause', authorizationHeader)
}

export function adminResumeDeletions(authorizationHeader: Authorization): Promise<DeletionsPause> {
  return adminFetch('/admin/deletions-pause/resume', authorizationHeader, { method: 'POST' })
}

/** Accounts with data here whose sign-in no longer exists. */
export function adminListGoneAccounts(authorizationHeader: Authorization): Promise<GoneAccount[]> {
  return adminFetch('/admin/gone-accounts', authorizationHeader)
}

export function adminDeleteGoneAccount(
  id: string,
  authorizationHeader: Authorization,
): Promise<DeleteGoneAccountAnswer> {
  return adminFetch(`/admin/gone-accounts/${encodeURIComponent(id)}/delete`, authorizationHeader, { method: 'POST' })
}

// ── Badge samples (opt-in, from the screen tracker) ────────────────────────

async function meFetch<T>(path: string, authorizationHeader: Authorization, options: RequestOptions = {}): Promise<T> {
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
    throw withStatus(response.status, `Request failed: ${response.status}`)
  }
  return response.json()
}

export function shareBadgeSample(
  sample: unknown,
  authorizationHeader: Authorization,
): Promise<CreateBadgeSampleAnswer> {
  return meFetch('/me/badge-samples', authorizationHeader, {
    method: 'POST',
    body: JSON.stringify(validateBody(CreateBadgeSampleInputSchema, sample)),
  })
}

export function countSharedBadgeSamples(authorizationHeader: Authorization): Promise<CountBadgeSamplesAnswer> {
  return meFetch('/me/badge-samples/count', authorizationHeader)
}

export function deleteSharedBadgeSamples(authorizationHeader: Authorization): Promise<DeleteBadgeSamplesAnswer> {
  return meFetch('/me/badge-samples', authorizationHeader, { method: 'DELETE' })
}

// ── Goal ranks ─────────────────────────────────────────────────────────────

/** The account's goal rank per mode, e.g. { "world-tour": "Gold 2" }. */
/** Adds one to today's total of `name`. Use countUse() in usage.ts. */
export async function addUse(name: Counted, authorizationHeader: Authorization): Promise<void> {
  if (!authorizationHeader) throw new Error('Missing authorization header')
  const response = await fetch(`${requireApiBaseUrl()}/me/usage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: authorizationHeader },
    body: JSON.stringify(validateBody(CountUseInputSchema, { name })),
    signal: giveUp(),
  })
  if (!response.ok) throw withStatus(response.status, `Couldn't count: ${response.status}`)
}

export async function getGoals(authorizationHeader: Authorization): Promise<GoalsAnswer['goals']> {
  return (await meFetch<GoalsAnswer>('/me/goals', authorizationHeader)).goals
}

export function setGoal(mode: GameMode, badge: string, authorizationHeader: Authorization): Promise<SetGoalAnswer> {
  return meFetch(`/me/goals/${mode}`, authorizationHeader, {
    method: 'PUT',
    body: JSON.stringify(validateBody(SetGoalInputSchema, { badge })),
  })
}

// ── Feature flags ───────────────────────────────────────────────────────────

export async function getFlags(authorizationHeader: Authorization): Promise<MyFlagsAnswer> {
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

async function adminFetch<T>(
  path: string,
  authorizationHeader: Authorization,
  options: RequestOptions = {},
): Promise<T> {
  if (!authorizationHeader) {
    throw withStatus(401, 'Missing authorization header')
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
    throw withStatus(response.status, `Admin request failed: ${response.status}`)
  }

  return response.json()
}

export function adminGetStats(withAdmins: boolean, authorizationHeader: Authorization): Promise<UsageStats> {
  return adminFetch(`/admin/stats${withAdmins ? '?admins=1' : ''}`, authorizationHeader)
}

export function adminGetUsage(withAdmins: boolean, authorizationHeader: Authorization): Promise<UsageCounts> {
  return adminFetch(`/admin/usage${withAdmins ? '?admins=1' : ''}`, authorizationHeader)
}

/** The newest that nobody reviewed yet, at most 200. `kind`: see BadgeSampleKindSchema; without it, all. */
export function adminListBadgesToReview(kind: string, authorizationHeader: Authorization): Promise<BadgeSampleInfo[]> {
  const query = new URLSearchParams({ reviewed: 'no', limit: '200', ...(kind ? { kind } : {}) })
  return adminFetch(`/admin/badge-samples?${query}`, authorizationHeader)
}

export async function adminGetBadgePicture(id: string, authorizationHeader: Authorization): Promise<Blob> {
  if (!authorizationHeader) throw withStatus(401, 'Missing authorization header')
  const response = await fetch(`${requireApiBaseUrl()}/admin/badge-samples/${encodeURIComponent(id)}/image`, {
    headers: { Authorization: authorizationHeader },
    signal: giveUp(),
  })
  if (!response.ok) throw withStatus(response.status, `Admin request failed: ${response.status}`)
  return response.blob()
}

/** What a badge really is, or that it isn't one. Null for both takes the review back. */
export function adminReviewBadge(
  id: string,
  review: ReviewBadgeSampleInput,
  authorizationHeader: Authorization,
): Promise<ReviewBadgeSampleAnswer> {
  return adminFetch(`/admin/badge-samples/${encodeURIComponent(id)}`, authorizationHeader, {
    method: 'PATCH',
    body: JSON.stringify(validateBody(ReviewBadgeSampleInputSchema, review)),
  })
}

/** `mode`: a game mode, or empty for both. */
export function adminGetBadgeMetrics(
  days: number,
  mode: string,
  authorizationHeader: Authorization,
): Promise<BadgeMetrics> {
  const query = new URLSearchParams({ days: String(days), ...(mode ? { mode } : {}) })
  return adminFetch(`/admin/badge-metrics?${query}`, authorizationHeader)
}

export function adminListFlags(authorizationHeader: Authorization): Promise<Flag[]> {
  return adminFetch('/admin/flags', authorizationHeader)
}

export function adminCreateFlag(
  key: string,
  description: string | undefined,
  authorizationHeader: Authorization,
): Promise<Flag> {
  return adminFetch('/admin/flags', authorizationHeader, {
    method: 'POST',
    body: JSON.stringify(validateBody(CreateFlagInputSchema, { key, description })),
  })
}

export function adminToggleFlag(
  key: string,
  enabledGlobally: boolean,
  authorizationHeader: Authorization,
): Promise<Flag> {
  return adminFetch(`/admin/flags/${encodeURIComponent(key)}`, authorizationHeader, {
    method: 'PATCH',
    body: JSON.stringify(validateBody(ToggleFlagInputSchema, { enabledGlobally })),
  })
}

export function adminSearchUsers(email: string, authorizationHeader: Authorization): Promise<FoundUser[]> {
  return adminFetch(`/admin/users?email=${encodeURIComponent(email)}`, authorizationHeader)
}

export function adminSetUserOverride(
  userId: string,
  flagKey: string,
  enabled: boolean,
  authorizationHeader: Authorization,
): Promise<SetUserOverrideAnswer> {
  return adminFetch(
    `/admin/users/${encodeURIComponent(userId)}/flags/${encodeURIComponent(flagKey)}`,
    authorizationHeader,
    { method: 'PUT', body: JSON.stringify(validateBody(SetUserOverrideInputSchema, { enabled })) },
  )
}

export function adminClearUserOverride(
  userId: string,
  flagKey: string,
  authorizationHeader: Authorization,
): Promise<ClearUserOverrideAnswer> {
  return adminFetch(
    `/admin/users/${encodeURIComponent(userId)}/flags/${encodeURIComponent(flagKey)}`,
    authorizationHeader,
    { method: 'DELETE' },
  )
}

export function adminSetUserAdmin(
  userId: string,
  isAdmin: boolean,
  authorizationHeader: Authorization,
): Promise<SetUserAdminAnswer> {
  return adminFetch(`/admin/users/${encodeURIComponent(userId)}`, authorizationHeader, {
    method: 'PATCH',
    body: JSON.stringify(validateBody(SetUserAdminInputSchema, { isAdmin })),
  })
}

/** `fresh`: not the token Clerk has at hand, which the server just turned down. */
export async function getAuthorizationHeader({ fresh = false }: { fresh?: boolean } = {}): Promise<Authorization> {
  try {
    const { getAuthToken } = await import('./clerk')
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
