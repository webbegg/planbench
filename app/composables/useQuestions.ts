import { openQuestions, type PlanIssue } from '#shared/types/issue'

/** The notebook's ticket files and the grilling queue (open grilling/research tickets, blocking first). */
export function useQuestions(notebookId: string) {
  const toast = useToast()
  const base = `/api/notebooks/${notebookId}/issues`
  const issues = ref<PlanIssue[]>([])
  const recording = ref<string>()
  const open = computed(() => openQuestions(issues.value))
  const byFile = computed(() => new Map(issues.value.map(i => [i.file, i])))

  async function load() {
    try {
      issues.value = await api<PlanIssue[]>(base)
    } catch (e) {
      toast.add({ title: 'Could not load the questions', description: errorMessage(e), color: 'error' })
    }
  }

  /** Writes the answer into the ticket and the map; resolves to the resolved ticket. */
  async function answer(file: string, text: string): Promise<PlanIssue | undefined> {
    recording.value = file
    try {
      const issue = await api<PlanIssue>(`${base}/answer`, { method: 'POST', body: { file, answer: text } })
      await load()
      return issue
    } catch (e) {
      toast.add({ title: 'Could not record the answer', description: errorMessage(e), color: 'error' })
    } finally {
      recording.value = undefined
    }
  }

  return { issues, open, byFile, recording, load, answer }
}
