import type { InjectionKey, Ref } from 'vue'
import type { Source } from '#shared/types/notebook'

export type AddSourceInput = { url: string } | { note: { title: string, markdown: string } }

export interface SourcesApi {
  sources: Ref<Source[]>
  byId: Ref<Map<string, Source>>
  /** Source ids with a request in flight (refresh/summarize/remove). */
  busy: Ref<Set<string>>
  loading: Ref<boolean>
  list: () => Promise<void>
  add: (input: AddSourceInput) => Promise<Source | undefined>
  remove: (sourceId: string) => Promise<void>
  refresh: (sourceId: string) => Promise<void>
  summarize: (sourceId: string) => Promise<void>
}

/** Shared with the editor's resource cards (node views) through provide/inject. */
export const SOURCES_KEY: InjectionKey<SourcesApi> = Symbol('notebook-sources')

/** Lists and mutates the sources of one notebook, with toasts on success and failure. */
export function useSources(notebookId: string): SourcesApi {
  const toast = useToast()
  const sources = ref<Source[]>([])
  // True until the first list() completes, so cards don't flag their source as removed meanwhile
  const loading = ref(true)
  const busy = ref(new Set<string>())
  const byId = computed(() => new Map(sources.value.map(s => [s.id, s])))
  const base = `/api/notebooks/${notebookId}/sources`

  function upsert(source: Source) {
    const i = sources.value.findIndex(s => s.id === source.id)
    if (i === -1) sources.value.push(source)
    else sources.value.splice(i, 1, source)
  }

  async function track(sourceId: string, fn: () => Promise<void>) {
    busy.value.add(sourceId)
    try {
      await fn()
    } finally {
      busy.value.delete(sourceId)
    }
  }

  async function list() {
    loading.value = true
    try {
      sources.value = await api<Source[]>(base)
    } catch (e) {
      toast.add({ title: 'Could not load sources', description: errorMessage(e), color: 'error' })
    } finally {
      loading.value = false
    }
  }

  async function add(input: AddSourceInput) {
    try {
      const source = await api<Source>(base, { method: 'POST', body: input })
      upsert(source)
      toast.add({ title: 'Resource added', description: source.title, color: 'success', icon: 'i-lucide-check' })
      return source
    } catch (e) {
      toast.add({ title: 'Could not add resource', description: errorMessage(e), color: 'error' })
      return undefined
    }
  }

  async function remove(sourceId: string) {
    await track(sourceId, async () => {
      try {
        await api(`${base}/${sourceId}`, { method: 'DELETE' })
        sources.value = sources.value.filter(s => s.id !== sourceId)
        toast.add({ title: 'Source removed', color: 'success' })
      } catch (e) {
        toast.add({ title: 'Could not remove source', description: errorMessage(e), color: 'error' })
      }
    })
  }

  async function refresh(sourceId: string) {
    await track(sourceId, async () => {
      try {
        const source = await api<Source>(`${base}/${sourceId}/refresh`, { method: 'POST' })
        upsert(source)
        toast.add({ title: 'Source refreshed', description: source.title, color: 'success' })
      } catch (e) {
        toast.add({ title: 'Could not refresh source', description: errorMessage(e), color: 'error' })
      }
    })
  }

  async function summarize(sourceId: string) {
    await track(sourceId, async () => {
      try {
        const source = await api<Source>(`${base}/${sourceId}/summarize`, { method: 'POST' })
        upsert(source)
        toast.add({ title: 'Summary ready', description: source.title, color: 'success' })
      } catch (e) {
        toast.add({ title: 'Could not summarize source', description: errorMessage(e), color: 'error' })
      }
    })
  }

  return { sources, byId, busy, loading, list, add, remove, refresh, summarize }
}
