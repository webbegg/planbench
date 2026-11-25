import { z } from 'zod'

const body = z.object({
  file: z.string().regex(/^issues\/\d{2,3}-[a-z0-9][a-z0-9-]*\.md$/, 'Not a ticket file'),
  answer: z.string().trim().min(1).max(4000)
})

/**
 * Records the user's answer to a ticket: `## Answer`, `Status: resolved`, and a line in the
 * map's "Decisions so far". Returns the resolved ticket.
 */
export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')!
  const { file, answer } = await readBodyWith(event, body)
  return withStoreErrors(() => useNotebookStore().answerIssue(id, file, answer))
})
