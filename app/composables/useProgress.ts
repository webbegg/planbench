import { useDocumentVisibility } from '@vueuse/core'
import type { Notebook } from '#shared/types/notebook'
import type { ProgressResponse } from '#shared/types/progress'

const POLL_MS = 5000

/**
 * Polls the notebook's implementation progress every 5s while the component using it
 * is mounted (the Progress tab) and the browser tab is visible.
 */
export function useProgress(notebookId: string) {
  const base = `/api/notebooks/${notebookId}`
  const data = ref<ProgressResponse | null>(null)
  const loading = ref(false)
  const error = ref<string>()
  const visibility = useDocumentVisibility()

  let timer: ReturnType<typeof setTimeout> | undefined
  let active = false
  let inFlight = false

  function stop() {
    if (timer) clearTimeout(timer)
    timer = undefined
  }

  function schedule() {
    stop()
    if (active && visibility.value === 'visible') timer = setTimeout(refresh, POLL_MS)
  }

  async function refresh() {
    if (inFlight) return
    inFlight = true
    loading.value = !data.value
    try {
      data.value = await api<ProgressResponse>(`${base}/progress`)
      error.value = undefined
    } catch (e) {
      error.value = errorMessage(e)
    } finally {
      inFlight = false
      loading.value = false
      schedule()
    }
  }

  /** Sets (or clears with '') the brigadev feature doc and reloads. */
  async function saveProgressDoc(progressDoc: string): Promise<Notebook> {
    const updated = await api<Notebook>(base, { method: 'PATCH', body: { progressDoc } })
    await refresh()
    return updated
  }

  watch(visibility, (state) => {
    if (!active) return
    if (state === 'visible') refresh()
    else stop()
  })

  onMounted(() => {
    active = true
    refresh()
  })
  onScopeDispose(() => {
    active = false
    stop()
  })

  return { data, loading, error, refresh, saveProgressDoc }
}
