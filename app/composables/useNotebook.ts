import type { JSONContent } from '@tiptap/core'
import { useDebounceFn } from '@vueuse/core'
import type { Notebook } from '#shared/types/notebook'

export type SaveState = 'idle' | 'saving' | 'saved' | 'error'

/** Loads one notebook and autosaves its document and settings. */
export async function useNotebook(id: string) {
  // Composables needing the Nuxt instance must run before the first await
  const toast = useToast()
  const saveState = ref<SaveState>('idle')
  const saveError = ref<string>()
  const { data: notebook, error } = await useFetch<Notebook>(`/api/notebooks/${id}`)

  async function save(patch: Partial<Pick<Notebook, 'title' | 'repoPath' | 'doc'>>) {
    saveState.value = 'saving'
    try {
      const updated = await api<Notebook>(`/api/notebooks/${id}`, { method: 'PATCH', body: patch })
      // Don't overwrite the live document: the editor already holds it
      if (notebook.value) Object.assign(notebook.value, { ...updated, doc: notebook.value.doc })
      saveState.value = 'saved'
      saveError.value = undefined
    } catch (e) {
      saveState.value = 'error'
      saveError.value = errorMessage(e)
      toast.add({ title: 'Save failed', description: saveError.value, color: 'error' })
    }
  }

  const saveDoc = useDebounceFn((doc: JSONContent) => save({ doc }), 800)

  return { notebook, error, saveState, saveError, save, saveDoc }
}
