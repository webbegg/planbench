import { useTriageJobs } from '../../../../agents/jobs'

/** Cancels the running triage, if any. */
export default defineEventHandler((event) => {
  const id = getRouterParam(event, 'id')!
  const jobs = useTriageJobs()
  const job = jobs.latestJob(id)
  return { cancelled: !!job && jobs.cancelJob(job.id) }
})
