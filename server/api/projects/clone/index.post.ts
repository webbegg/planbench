import { z } from 'zod'
import type { AddProjectResponse, CloneJobView } from '../../../../shared/types/project'
import { CloneError } from '../../../projects/clone'

const body = z.object({
  remoteUrl: z.string().min(1).max(500),
  name: z.string().max(200).optional()
}).strict()

/**
 * Starts a background clone (poll `GET /api/projects/clone/:job`). A repository that is already a
 * project is returned instead (`existed`); the project is registered only once the clone succeeds.
 */
export default defineEventHandler(async (event): Promise<{ job: CloneJobView } | AddProjectResponse> => {
  const { remoteUrl, name } = await readBodyWith(event, body)
  const store = useNotebookStore()
  const plan = await withStoreErrors(() => store.planClone(remoteUrl))
  if (plan.project) return { project: plan.project, existed: true }
  try {
    const job = useCloneJobs().start(
      { remoteUrl: plan.remoteUrl, name: name?.trim() || plan.name, dest: plan.dest },
      async ({ signal, onProgress }) => (await store.cloneProject({ remoteUrl: plan.remoteUrl, name }, { signal, onProgress })).id
    )
    return { job }
  } catch (error) {
    if (error instanceof CloneError) throw createError({ status: error.status, message: error.message })
    throw error
  }
})
