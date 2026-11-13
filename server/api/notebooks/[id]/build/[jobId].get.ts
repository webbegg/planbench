import { jobView, useIntentJobs } from '../../../../intent/jobs'

/** One build; `?after=<n>` returns only the events after index `n`. */
export default defineEventHandler((event) => {
  const id = getRouterParam(event, 'id')!
  const jobId = getRouterParam(event, 'jobId')!
  const job = useIntentJobs().getJob(jobId)
  if (!job || job.notebookId !== id) throw createError({ status: 404, message: 'Build not found' })

  const raw = getQuery(event).after
  const after = typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : undefined
  return jobView(job, after)
})
