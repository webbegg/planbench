export type IntentEventKind = 'status' | 'text' | 'tool' | 'denied' | 'result' | 'error'

export interface IntentEvent {
  at: string
  kind: IntentEventKind
  text: string
}

export interface IntentBuildJob {
  id: string
  notebookId: string
  status: 'running' | 'done' | 'error' | 'cancelled'
  events: IntentEvent[]
  files?: string[]
  error?: string
  startedAt: string
  finishedAt?: string
  eventOffset: number
  eventCount: number
}

const POLL_MS = 1500

/** Starts, polls and cancels the notebook's "Build intent" agent run, and previews the pack files. */
export function useIntentBuild(notebookId: string) {
  const base = `/api/notebooks/${notebookId}`
  const job = ref<IntentBuildJob | null>(null)
  const starting = ref(false)
  const cancelling = ref(false)
  const error = ref<string>()
  const running = computed(() => job.value?.status === 'running')

  const preview = reactive<{ path?: string, content?: string, loading: boolean, error?: string }>({ loading: false })

  let timer: ReturnType<typeof setTimeout> | undefined
  let disposed = false

  function stopPolling() {
    if (timer) clearTimeout(timer)
    timer = undefined
  }

  function schedule() {
    stopPolling()
    if (!disposed && job.value?.status === 'running') timer = setTimeout(poll, POLL_MS)
  }

  /** Merges a view that may hold only the events after `eventOffset`. */
  function merge(view: IntentBuildJob) {
    const known = job.value?.id === view.id ? job.value.events.slice(0, view.eventOffset) : []
    job.value = { ...view, events: [...known, ...view.events], eventOffset: 0 }
  }

  async function poll() {
    const current = job.value
    if (!current) return
    try {
      const after = current.events.length - 1
      const view = await api<IntentBuildJob>(`${base}/build/${current.id}`, { query: after >= 0 ? { after } : {} })
      merge(view)
      error.value = undefined
    } catch (e) {
      error.value = errorMessage(e)
    }
    schedule()
  }

  async function loadLatest() {
    try {
      const view = await api<IntentBuildJob | null>(`${base}/build/latest`)
      if (view) merge(view)
      schedule()
    } catch (e) {
      error.value = errorMessage(e)
    }
  }

  async function start(beforeStart?: () => Promise<void>) {
    starting.value = true
    error.value = undefined
    preview.path = undefined
    try {
      await beforeStart?.()
      merge(await api<IntentBuildJob>(`${base}/build`, { method: 'POST' }))
      schedule()
    } catch (e) {
      error.value = errorMessage(e)
    } finally {
      starting.value = false
    }
  }

  async function cancel() {
    if (!job.value) return
    cancelling.value = true
    try {
      await api(`${base}/build/${job.value.id}/cancel`, { method: 'POST' })
      await poll()
    } catch (e) {
      error.value = errorMessage(e)
    } finally {
      cancelling.value = false
    }
  }

  async function openFile(path: string) {
    preview.path = path
    preview.content = undefined
    preview.error = undefined
    preview.loading = true
    try {
      const file = await api<{ path: string, content: string }>(`${base}/intent/file`, { query: { path } })
      if (preview.path === path) preview.content = file.content
    } catch (e) {
      if (preview.path === path) preview.error = errorMessage(e)
    } finally {
      preview.loading = false
    }
  }

  onMounted(loadLatest)
  onScopeDispose(() => {
    disposed = true
    stopPolling()
  })

  return { job, running, starting, cancelling, error, preview, start, cancel, loadLatest, openFile }
}
