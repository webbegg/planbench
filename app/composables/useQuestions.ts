import { deferredQuestions, openQuestions, type PlanIssue } from '#shared/types/issue'

/** The notebook's ticket files and the grilling queue (open grilling/research tickets, blocking first). */
export function useQuestions(notebookId: string) {
  const toast = useToast()
  const base = `/api/notebooks/${notebookId}/issues`
  const issues = ref<PlanIssue[]>([])
  const recording = ref<string>()
  const open = computed(() => openQuestions(issues.value))
  const deferred = computed(() => deferredQuestions(issues.value))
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

  /** "Decide later": the ticket waits on an assumption the map records. */
  async function defer(file: string, assumption: string): Promise<PlanIssue | undefined> {
    recording.value = file
    try {
      const issue = await api<PlanIssue>(`${base}/defer`, { method: 'POST', body: { file, assumption } })
      await load()
      return issue
    } catch (e) {
      toast.add({ title: 'Could not put the question off', description: errorMessage(e), color: 'error' })
    } finally {
      recording.value = undefined
    }
  }

  const tasks = computed(() => issues.value.filter(i => i.type === 'task'))
  const creatingTasks = ref(false)

  /** Splits the approved plan into task tickets; resolves to how many were written, kept and removed. */
  async function createTasks() {
    creatingTasks.value = true
    try {
      const result = await api<{ created: number, kept: number, removed: number, issues: PlanIssue[] }>(`/api/notebooks/${notebookId}/tasks`, { method: 'POST' })
      issues.value = result.issues
      return result
    } catch (e) {
      toast.add({ title: 'Could not create the tasks', description: errorMessage(e), color: 'error' })
    } finally {
      creatingTasks.value = false
    }
  }

  return { issues, open, deferred, byFile, tasks, recording, creatingTasks, load, answer, defer, createTasks }
}
