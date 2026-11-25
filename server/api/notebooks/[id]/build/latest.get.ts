import { jobView, useIntentJobs } from '../../../../intent/jobs'

/** Latest build of the notebook (running or finished), or `null` when none ran since the server started. */
export default defineEventHandler((event) => {
  const id = getRouterParam(event, 'id')!
  const job = useIntentJobs().latestJob(id)
  return job ? jobView(job) : null
})
