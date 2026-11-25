import type { TriageView } from '#shared/types/triage'

export interface TriageEvent {
  at: string
  kind: 'status' | 'text' | 'tool' | 'denied' | 'result' | 'error'
  text: string
}

/** A triage agent run as polled from the server (`JobView`). */
export interface TriageJob {
  id: string
  notebookId: string
  status: 'running' | 'done' | 'error' | 'cancelled'
  events: TriageEvent[]
  error?: string
  startedAt: string
  finishedAt?: string
  eventOffset: number
  eventCount: number
}

export type TriageResponse = TriageView & { job: TriageJob | null }

const POLL_MS = 1500

/** Loads the notebook's triage, starts or cancels a run, and polls it until it finishes. */
export function useTriage(notebookId: string, onFinished?: () => Promise<void> | void) {
  const base = `/api/notebooks/${notebookId}/triage`
  const view = ref<TriageView>({ stale: false })
  const job = ref<TriageJob | null>(null)
  const starting = ref(false)
  const error = ref<string>()
  const running = computed(() => starting.value || job.value?.status === 'running')

  let timer: ReturnType<typeof setTimeout> | undefined
  let disposed = false
  onScopeDispose(() => {
    disposed = true
    clearTimeout(timer)
  })

  function merge(next: TriageJob | null) {
    if (!next) return
    const known = job.value?.id === next.id ? job.value.events.slice(0, next.eventOffset) : []
    job.value = { ...next, events: [...known, ...next.events], eventOffset: 0 }
  }

  async function load() {
    const wasRunning = job.value?.status === 'running'
    const sameJob = job.value?.id
    const after = job.value && job.value.events.length ? job.value.events.length - 1 : undefined
    try {
      const res = await api<TriageResponse>(base, { query: after !== undefined ? { after } : {} })
      view.value = { stale: res.stale, ...(res.triage && { triage: res.triage }) }
      if (res.job && res.job.id !== sameJob) job.value = null
      merge(res.job)
      error.value = undefined
      if (wasRunning && job.value?.status !== 'running') await onFinished?.()
    } catch (e) {
      error.value = errorMessage(e)
    }
    clearTimeout(timer)
    if (!disposed && job.value?.status === 'running') timer = setTimeout(load, POLL_MS)
  }

  async function start(beforeStart?: () => Promise<void>) {
    starting.value = true
    error.value = undefined
    try {
      await beforeStart?.()
      job.value = await api<TriageJob>(base, { method: 'POST' })
      clearTimeout(timer)
      timer = setTimeout(load, POLL_MS)
    } catch (e) {
      error.value = errorMessage(e)
    } finally {
      starting.value = false
    }
  }

  async function cancel() {
    try {
      await api<{ cancelled: boolean }>(base, { method: 'DELETE' })
    } catch (e) {
      error.value = errorMessage(e)
    }
  }

  return { view, job, running, error, load, start, cancel }
}
