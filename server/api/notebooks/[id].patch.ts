import { z } from 'zod'

const body = z.object({
  title: z.string().optional(),
  repoPath: z.string().optional(),
  doc: z.record(z.string(), z.unknown()).optional()
})

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')!
  const patch = await readBodyWith(event, body)
  return withStoreErrors(() => useNotebookStore().update(id, patch))
})
