import { stat } from 'node:fs/promises'
import { runIntentBuild } from '../../../intent/build'
import { JobConflictError, jobView, useIntentJobs } from '../../../intent/jobs'
import { intentDir, IntentError } from '../../../intent/writer'

/** Starts the "Build intent" agent for the notebook; progress is polled via `build/<jobId>`. */
export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')!
  const store = useNotebookStore()
  const [notebook, sources, { states: stages }] = await withStoreErrors(() => Promise.all([store.require(id), store.listSources(id), store.stages(id)]))
  const repoPath = notebook.repoPath
  if (!repoPath) throw createError({ status: 400, message: 'Set a target repository in notebook settings' })

  // `claude-code`: no ANTHROPIC_API_KEY needed, the Claude Code binary signs in with its own login
  const { auth, reason } = aiAuth()
  if (auth === 'none') throw createError({ status: 503, message: reason })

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
  const codePath = claudeCodePath()

  try {
    const job = useIntentJobs().startJob(id, async ({ signal, emit }) => {
      const { files, result } = await runIntentBuild({ repoPath, notebook, sources, stages, githubToken, claudeCodePath: codePath, model, query, onEvent: emit, signal })
      return { files, error: result.status === 'error' ? result.message : undefined }
    })
    return jobView(job)
  } catch (error) {
    if (error instanceof JobConflictError) throw createError({ status: error.status, message: error.message })
    throw error
  }
})
