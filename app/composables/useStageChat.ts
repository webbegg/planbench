import type { StageChatMessage, StageChatResponse, ContextChip } from '#shared/types/stage-chat'
import type { StageKey } from '#shared/types/stages'

/**
 * The side chat of one notebook's stages. `send` streams the assistant reply into `draft`
 * (raw text, including any `<edit>` blocks) and resolves with the persisted assistant message.
 */
export function useStageChat(notebookId: string, stage: Ref<StageKey | undefined>, readRepo: Ref<boolean> = ref(true)) {
  const toast = useToast()
  const messages = ref<StageChatMessage[]>([])
  const chips = ref<ContextChip[]>([])
  const loading = ref(false)
  const sending = ref(false)
  const draft = ref('')
  /** Repository lookups of the reply being written ("Read src/pay.ts"), oldest first. */
  const activity = ref<string[]>([])
  let controller: AbortController | undefined

  const url = (key: StageKey) => `/api/notebooks/${notebookId}/stages/${key}/chat`

  function apply(res: StageChatResponse) {
    messages.value = res.messages
    chips.value = res.chips
  }

  async function load() {
    const key = stage.value
    if (!key) {
      messages.value = []
      chips.value = []
      return
    }
    loading.value = true
    try {
      const res = await api<StageChatResponse>(url(key), { query: { readRepo: readRepo.value ? '1' : '0' } })
      if (stage.value === key) apply(res)
    } catch (e) {
      toast.add({ title: 'Could not load the chat', description: errorMessage(e), color: 'error' })
    } finally {
      loading.value = false
    }
  }

  watch(stage, () => {
    controller?.abort()
    load()
  })
  watch(readRepo, () => load())

  async function send(message: string, selection?: string): Promise<StageChatMessage | undefined> {
    const key = stage.value
    if (!key || sending.value) return
    sending.value = true
    draft.value = ''
    activity.value = []
    controller = new AbortController()
    messages.value.push({ id: `local-${messages.value.length}`, role: 'user', content: message, at: new Date().toISOString(), ...(selection && { selection }) })
    try {
      const res = await fetch(url(key), {
        method: 'POST',
        headers: { 'content-type': 'application/json', [CSRF_HEADER]: '1' },
        body: JSON.stringify({ message, readRepo: readRepo.value, ...(selection && { selection }) }),
        signal: controller.signal
      })
      if (!res.ok || !res.body) {
        const data = await res.json().catch(() => undefined) as { message?: string } | undefined
        throw new Error(data?.message || `Chat failed (${res.status})`)
      }
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
      // The repo-aware chat sends event lines (lookups, then the reply); plain chat streams text
      const decode = res.headers.get(CHAT_EVENTS_HEADER) ? createChatEventDecoder() : undefined
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        if (!decode) {
          draft.value += value
          continue
        }
        for (const event of decode(value)) {
          if (event.type === 'tool') activity.value = [...activity.value, event.text]
          else if (event.type === 'text') draft.value = event.text
          else throw new Error(event.message)
        }
      }
      // The server persists both turns; reload to get their ids and the base fingerprint
      const fresh = await api<StageChatResponse>(url(key), { query: { readRepo: readRepo.value ? '1' : '0' } })
      if (stage.value !== key) return
      apply(fresh)
      return fresh.messages.findLast(m => m.role === 'assistant')
    } catch (e) {
      if ((e as Error).name !== 'AbortError') {
        toast.add({ title: 'The chat failed', description: errorMessage(e), color: 'error' })
        await load()
      }
    } finally {
      sending.value = false
      draft.value = ''
      activity.value = []
      controller = undefined
    }
  }

  function stop() {
    controller?.abort()
  }

  async function clear() {
    const key = stage.value
    if (!key) return
    try {
      apply(await api<StageChatResponse>(url(key), { method: 'DELETE' }))
    } catch (e) {
      toast.add({ title: 'Could not clear the chat', description: errorMessage(e), color: 'error' })
    }
  }

  return { messages, chips, loading, sending, draft, activity, load, send, stop, clear }
}
