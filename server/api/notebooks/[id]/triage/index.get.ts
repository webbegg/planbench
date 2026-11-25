import { jobView, useTriageJobs } from '../../../../intent/jobs'

/** The stored assessment (`stale` when the intake changed since) plus the latest run; `?after=<n>` pages its events. */
export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')!
  const view = await withStoreErrors(() => useNotebookStore().triage(id))
  const job = useTriageJobs().latestJob(id)
  const raw = getQuery(event).after
  const after = typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : undefined
  return { ...view, job: job ? jobView(job, after) : null }
})
