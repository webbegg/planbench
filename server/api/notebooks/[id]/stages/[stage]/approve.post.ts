import { z } from 'zod'

/** `fingerprint` is the version the user reviewed; approval fails if the stage changed since. */
const body = z.object({ fingerprint: z.string().regex(/^[0-9a-f]{64}$/) })

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')!
  const stage = getStageParam(event)
  const { fingerprint } = await readBodyWith(event, body)
  await withStoreErrors(() => useNotebookStore().approveStage(id, stage, fingerprint))
  return stagesResponse(id)
})
