import { stat } from 'node:fs/promises'
import { aiConfigProblem } from '../../../ai/config'
import { runIntentBuild } from '../../../intent/build'
import { JobConflictError, jobView, useIntentJobs } from '../../../intent/jobs'
import { intentDir, IntentError } from '../../../intent/writer'

/** Starts the "Build intent" agent for the notebook; progress is polled via `build/<jobId>`. */
export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')!
  const store = useNotebookStore()
  const [notebook, sources] = await withStoreErrors(() => Promise.all([store.require(id), store.listSources(id)]))
  const repoPath = notebook.repoPath
  if (!repoPath) throw createError({ status: 400, message: 'Set a target repository in notebook settings' })

  const problem = aiConfigProblem()
  if (problem) throw createError({ status: 503, message: problem })

  try {
    intentDir(repoPath, notebook.slug)
  } catch (error) {
    if (error instanceof IntentError) throw createError({ status: 400, message: error.message })
    throw error
  }
  const repo = await stat(repoPath).catch(() => null)
  if (!repo?.isDirectory()) throw createError({ status: 400, message: `Repository not found: ${repoPath}` })

  const { query } = await import('@anthropic-ai/claude-agent-sdk')
  const model = useRuntimeConfig().ai.agentModel
  const githubToken = sourceContext().config.githubToken

  try {
    const job = useIntentJobs().startJob(id, async ({ signal, emit }) => {
      const { files, result } = await runIntentBuild({ repoPath, notebook, sources, githubToken, model, query, onEvent: emit, signal })
      return { files, error: result.status === 'error' ? result.message : undefined }
    })
    return jobView(job)
  } catch (error) {
    if (error instanceof JobConflictError) throw createError({ status: error.status, message: error.message })
    throw error
  }
})
