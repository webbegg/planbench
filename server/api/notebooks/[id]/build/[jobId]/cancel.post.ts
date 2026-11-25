import { jobView, useIntentJobs } from '../../../../../intent/jobs'

/** Aborts a running build. Cancelling a finished build is a no-op that returns it unchanged. */
export default defineEventHandler((event) => {
  const id = getRouterParam(event, 'id')!
  const jobId = getRouterParam(event, 'jobId')!
  const jobs = useIntentJobs()
  const job = jobs.getJob(jobId)
  if (!job || job.notebookId !== id) throw createError({ status: 404, message: 'Build not found' })
  jobs.cancelJob(jobId)
  return jobView(job)
})
