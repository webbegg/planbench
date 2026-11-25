import type { CloneJobView } from '../../../../shared/types/project'

/** Cancels a running clone: git is stopped and the partial folder removed. */
export default defineEventHandler(async (event): Promise<CloneJobView> => {
  const jobs = useCloneJobs()
  const id = getRouterParam(event, 'job')!
  if (!jobs.cancel(id)) throw createError({ status: 409, message: 'This clone is not running' })
  await jobs.settled(id)
  return jobs.get(id)!
})
