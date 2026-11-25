import { z } from 'zod'

const body = z.object({
  title: z.string().optional(),
  repoPath: z.string().optional(),
  progressDoc: z.string().max(4096).optional(),
  doc: z.record(z.string(), z.unknown()).optional(),
  docMarkdown: z.string().max(2_000_000).optional(),
  risk: z.enum(['low', 'normal', 'high']).optional()
})

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')!
  const patch = await readBodyWith(event, body)
  return withStoreErrors(() => useNotebookStore().update(id, patch))
})
