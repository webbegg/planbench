import type { JSONContent } from '@tiptap/core'
import type { RiskLevel, StageKey, StageState } from '#shared/types/stages'
import type { SaveState } from './useNotebook'

export interface StagesResponse {
  risk: RiskLevel
  states: StageState[]
}

/**
 * Planning stages of one notebook. Every mutation returns the full, server-computed
 * state (status, locks, approvals), so the client never derives approval rules itself.
 */
export function useStages(notebookId: string) {
  const toast = useToast()
  const risk = ref<RiskLevel>('normal')
  const states = ref<StageState[]>([])
  const saveState = ref<SaveState>('idle')
  const busy = ref(false)
  const base = `/api/notebooks/${notebookId}/stages`

  const byKey = computed(() => new Map(states.value.map(s => [s.key, s])))

  // Keep the live editor document: the editor already holds it and may be ahead of the server
  function apply(res: StagesResponse, keepDocOf?: StageKey) {
    const live = keepDocOf && byKey.value.get(keepDocOf)?.record?.doc
    risk.value = res.risk
    states.value = res.states.map(s => (s.key === keepDocOf && live && s.record ? { ...s, record: { ...s.record, doc: live } } : s))
  }

  async function load() {
    apply(await api<StagesResponse>(base))
  }

  /** Writes the live doc into local state immediately (the server save is debounced by the caller). */
  function setLocalDoc(key: StageKey, doc: JSONContent) {
    const state = byKey.value.get(key)
    if (state?.record) state.record.doc = doc
  }

  async function save(key: StageKey, doc: JSONContent | undefined, docMarkdown: string) {
    saveState.value = 'saving'
    try {
      apply(await api<StagesResponse>(`${base}/${key}`, { method: 'PATCH', body: { doc, docMarkdown } }), key)
      saveState.value = 'saved'
      return true
    } catch (e) {
      saveState.value = 'error'
      toast.add({ title: 'Save failed', description: errorMessage(e), color: 'error' })
      return false
    }
  }

  async function run(fn: () => Promise<StagesResponse>, success?: string) {
    busy.value = true
    try {
      apply(await fn())
      if (success) toast.add({ title: success, color: 'success', icon: 'i-lucide-check' })
    } catch (e) {
      toast.add({ title: 'Action failed', description: errorMessage(e), color: 'error' })
    } finally {
      busy.value = false
    }
  }

  /** Approves the exact version identified by `fingerprint` (the one the user is looking at). */
  const approve = (key: StageKey, fingerprint: string) =>
    run(() => api<StagesResponse>(`${base}/${key}/approve`, { method: 'POST', body: { fingerprint } }), 'Stage approved')

  const revoke = (key: StageKey) =>
    run(() => api<StagesResponse>(`${base}/${key}/approve`, { method: 'DELETE' }), 'Approval revoked')

  async function setRisk(value: RiskLevel) {
    await run(async () => {
      await api<unknown>(`/api/notebooks/${notebookId}`, { method: 'PATCH', body: { risk: value } })
      return api<StagesResponse>(base)
    })
  }

  return { risk, states, byKey, saveState, busy, load, setLocalDoc, save, approve, revoke, setRisk }
}
