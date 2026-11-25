import { runTriage } from '../../../../ai/triage'
import { JobConflictError, jobView, useTriageJobs } from '../../../../agents/jobs'

/**
 * Starts triage: a read-only agent reads the intake and the project's repository, then the
 * assessment is written as tickets, map fog and a `state.json` record. Poll `GET triage`.
 */
export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')!
  const store = useNotebookStore()
  const input = await withStoreErrors(() => store.triageInput(id))

  const { auth, reason } = aiAuth()
  if (auth === 'none') throw createError({ status: 503, message: reason })

  const { query } = await import('@anthropic-ai/claude-agent-sdk')
  const model = useRuntimeConfig().ai.agentModel
  const codePath = claudeCodePath()

  try {
    const job = useTriageJobs().startJob(id, async ({ signal, emit }) => {
      const result = await runTriage({ repoPath: input.repoPath, input, model, query, claudeCodePath: codePath, onEvent: emit, signal })
      if (signal.aborted) return { files: [] }
      const record = await store.saveTriage(id, result, input.inputFingerprint)
      const files = [...new Set(record.gaps.map(g => g.issue).filter((f): f is string => !!f))]
      emit({ at: new Date().toISOString(), kind: 'status', text: `Wrote map.md and ${files.length} ticket${files.length === 1 ? '' : 's'}` })
      return { files }
    })
    return jobView(job)
  } catch (error) {
    if (error instanceof JobConflictError) throw createError({ status: error.status, message: error.message })
    throw error
  }
})
