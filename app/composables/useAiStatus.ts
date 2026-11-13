export interface AiStatus {
  auth: 'api-key' | 'claude-code' | 'none'
  completions: boolean
  reason?: string
}

/**
 * The server's AI auth mode (`null` until known). Every caller shares one request and one value: `useFetch`
 * keeps keyed data in the Nuxt payload, so it is fetched during SSR and hydrated without a mismatch.
 */
export function useAiStatus() {
  const { data } = useFetch<AiStatus>('/api/ai/status', { key: 'ai-status', dedupe: 'defer' })
  return computed(() => data.value ?? null)
}
