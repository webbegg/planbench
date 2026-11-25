import { z } from 'zod'

const body = z.object({
  repoPath: z.string().min(1),
  name: z.string().max(200).optional()
})

export default defineEventHandler(async (event) => {
  const input = await readBodyWith(event, body)
  return withStoreErrors(() => useNotebookStore().createProject(input))
})
