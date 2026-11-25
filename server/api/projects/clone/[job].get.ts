import type { CloneJobView } from '../../../../shared/types/project'

/** A background clone: stage, percent, stalled flag, and the project id once done. */
export default defineEventHandler((event): CloneJobView => {
  const job = useCloneJobs().get(getRouterParam(event, 'job')!)
  if (!job) throw createError({ status: 404, message: 'Clone not found (the server may have restarted)' })
  return job
})
