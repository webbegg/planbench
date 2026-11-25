import { z } from 'zod'

const body = z.object({
  file: z.string().regex(/^issues\/\d{2,3}-[a-z0-9][a-z0-9-]*\.md$/, 'Not a ticket file'),
  assumption: z.string().trim().min(1).max(1000)
})

/**
 * "Decide later" on a non-blocking ticket: `Status: deferred`, the `Assumption:` the plan runs on,
 * and an "Assumed: …" line in the map's "Decisions so far". Returns the ticket.
 */
export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')!
  const { file, assumption } = await readBodyWith(event, body)
  return withStoreErrors(() => useNotebookStore().deferIssue(id, file, assumption))
})
