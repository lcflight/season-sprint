import { reactive, ref } from 'vue'
import { getApiKeys, createApiKey, revokeApiKey, getAuthorizationHeader } from '@/services/api'
import type { ApiKeyInfo } from '@season-sprint/shared'

export function useApiKeys() {
  const apiKeys = reactive<ApiKeyInfo[]>([])
  const isLoading = ref(false)
  const isLoaded = ref(false) // or having no keys means nothing
  const error = ref('')

  async function load() {
    isLoading.value = true
    error.value = ''
    try {
      const authHeader = await getAuthorizationHeader()
      if (!authHeader) throw new Error('Not authenticated')
      const keys = await getApiKeys(authHeader)
      apiKeys.splice(0, apiKeys.length, ...keys)
      isLoaded.value = true
    } catch (e) {
      error.value = 'Failed to load API keys.'
      console.error(e)
    } finally {
      isLoading.value = false
    }
  }

  async function create(name: string) {
    error.value = ''
    try {
      const authHeader = await getAuthorizationHeader()
      if (!authHeader) throw new Error('Not authenticated')
      const result = await createApiKey(name, authHeader)
      apiKeys.unshift(result)
      return result
    } catch (e) {
      // The server only refuses a key when there are 10 already.
      error.value =
        (e as { status?: number } | null)?.status === 400
          ? 'You can have up to 10 API keys. Revoke one to make another.'
          : 'Failed to create API key.'
      console.error(e)
      return null
    }
  }

  async function revoke(keyId: string) {
    error.value = ''
    try {
      const authHeader = await getAuthorizationHeader()
      if (!authHeader) throw new Error('Not authenticated')
      await revokeApiKey(keyId, authHeader)
      const idx = apiKeys.findIndex((k) => k.id === keyId)
      if (idx !== -1) apiKeys.splice(idx, 1)
      return true
    } catch (e) {
      error.value = 'Failed to revoke API key.'
      console.error(e)
      return false
    }
  }

  return { apiKeys, isLoading, isLoaded, error, load, create, revoke }
}
