import { z } from 'zod'

const body = z.object({
  doc: z.record(z.string(), z.unknown()).optional(),
  docMarkdown: z.string().max(2_000_000)
})

/** Saves a stage document (409 while an upstream stage is not approved). */
export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')!
  const stage = getStageParam(event)
  const input = await readBodyWith(event, body)
  await withStoreErrors(() => useNotebookStore().saveStage(id, stage, input))
  return stagesResponse(id)
})
