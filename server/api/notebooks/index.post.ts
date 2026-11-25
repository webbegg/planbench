import { z } from 'zod'

const body = z.object({
  title: z.string(),
  repoPath: z.string().optional()
})

export default defineEventHandler(async (event) => {
  const input = await readBodyWith(event, body)
  return withStoreErrors(() => useNotebookStore().create(input))
})
